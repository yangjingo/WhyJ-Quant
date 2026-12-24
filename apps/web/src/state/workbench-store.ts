import { browserViewStorage, draftKey, selectionKey, type ViewStorage } from "./view-persistence";
import type { ArtifactSummary, MarketSnapshot, Preferences, RunState, SessionSnapshot, Turn, WorkbenchClient, WorkspaceIdentity, WorkspaceSummary } from "../client/contract";
import { isWorkspaceSummary } from "../client/contract";

export interface ViewState {
  phase: "loading" | "ready" | "error";
  sessions: readonly WorkspaceSummary[];
  selected: string | null;
  snapshot: SessionSnapshot | null;
  preferences: Preferences;
  error: string | { message: string; values: readonly string[] } | null;
  draft: string;
  storageWarning: string | null;
  market: MarketSnapshot | null;
  marketError: string | null;
}

// Full snapshots may skip any number of SSE frames. Match by ID, keeping the common append path linear.
function byId<T extends { id: string }>(before: readonly T[], after: readonly T[], merge: (old: T, next: T) => T): readonly T[] {
  let index: Map<string, T> | undefined;
  const items = after.map((item, i) => {
    if (i >= before.length && !index) return item;
    const old = before[i]?.id === item.id ? before[i] : (index ??= new Map(before.map(value => [value.id, value]))).get(item.id);
    return old ? merge(old, item) : item;
  });
  return items.length === before.length && items.every((item, i) => item === before[i]) ? before : items;
}

function share<T extends object>(old: T, next: T): T {
  for (const key in old) if (old[key] !== next[key]) return next;
  for (const key in next) if (next[key] !== old[key]) return next;
  return old;
}

function reconcileTurn(old: Turn, next: Turn): Turn {
  let stableCards: Set<string> | undefined;
  const blocks = byId(old.blocks, next.blocks, (before, after) => {
    if (before.revision !== after.revision || before.type !== after.type) return after;
    if (after.type === "genui") {
      if (before.type !== "genui" || before.toolCallId !== after.toolCallId) return after;
      (stableCards ??= new Set()).add(after.toolCallId);
    }
    return before;
  });
  const activity = old.activity && next.activity ? byId(old.activity, next.activity, (before, after) => share(before, {
    ...after, result: before.result && after.result ? share(before.result, after.result) : after.result,
    marketCard: before.marketCard && after.marketCard && stableCards?.has(after.id) ? before.marketCard : after.marketCard,
  })) : next.activity;
  return share(old, { ...next, blocks, activity });
}

function reconcile(old: SessionSnapshot | null, next: SessionSnapshot): SessionSnapshot {
  if (!old || (old.revision ?? 0) > (next.revision ?? 0) || old.identity.workspaceId !== next.identity.workspaceId || old.identity.sessionId !== next.identity.sessionId
    || old.identity.runId !== next.identity.runId) return next;
  return { ...next, turns: byId(old.turns, next.turns, reconcileTurn) };
}

/** Projection owner only. Services/client own runs; views own drafts and selection. */
export function createWorkbenchStore(client: WorkbenchClient, storage: ViewStorage | undefined = client.mode === "host" ? browserViewStorage() : undefined) {
  let view: ViewState = {
    phase: "loading", sessions: [], selected: null, snapshot: null, error: null, draft: "", storageWarning: null, market: null, marketError: null,
    preferences: { model: "", source: "none", portfolio: "" },
  };
  const listeners = new Set<() => void>();
  let generation = 0;
  let reading: { id: string; latest?: SessionSnapshot; retry?: boolean } | undefined;
  let release: (() => void) | undefined;
  const runs = new Map<string, { id: string | null; state: RunState; revision?: number; retired: Set<string> }>();
  const acceptRun = ({ sessionId, runId }: WorkspaceIdentity, state: RunState, revision?: number) => {
    const prior = runs.get(sessionId);
    if (revision !== undefined && revision < (prior?.revision ?? -1)) return false;
    if (prior?.id && (!runId || prior.retired.has(runId) ||
      (prior.id === runId && prior.state !== "running" && prior.state !== "idle" && prior.state !== state))) return false;
    const retired = prior?.retired ?? new Set<string>();
    if (prior?.id && prior.id !== runId) retired.add(prior.id);
    runs.set(sessionId, { id: runId, state, revision: revision ?? prior?.revision, retired });
    return true;
  };
  const publish = (patch: Partial<ViewState>) => {
    view = { ...view, ...patch };
    listeners.forEach(listener => listener());
  };
  const report = (error: unknown) => publish({ error: error instanceof Error ? error.message : String(error) });
  const drafts = new Map<string, string>();
  let workspace = "";
  const persistence = <T>(action: () => T): T | undefined => {
    try { return action(); } catch { publish({ storageWarning: "浏览器无法保存草稿或会话选择。当前窗口仍可使用，关闭或刷新前请复制未发送内容。" }); }
  };
  const draft = (id: string) => {
    const key = draftKey(workspace, id);
    if (!drafts.has(key)) drafts.set(key, persistence(() => storage?.getItem(key)) ?? "");
    return drafts.get(key)!;
  };
  const saveDraft = (scope: string, id: string, text: string) => {
    const key = draftKey(scope, id); drafts.set(key, text);
    persistence(() => { if (text) storage?.setItem(key, text); else storage?.removeItem(key); });
    if (scope === workspace && view.selected === id) publish({ draft: text });
  };
  // A post-flush frame may supply instruments at the same revision exactly once.
  const provisional = new WeakSet<WorkspaceSummary>();
  const sessionsWithSnapshot = ({ identity, revision, state, summary }: SessionSnapshot) => {
    if (identity.workspaceId !== workspace || revision === undefined || !Number.isSafeInteger(revision)) return view.sessions;
    const index = view.sessions.findIndex(row => row.workspaceId === workspace && row.sessionId === identity.sessionId);
    const row = view.sessions[index];
    if (!row || revision < (row.revision ?? -1)) return view.sessions;
    const valid = isWorkspaceSummary(summary) && summary.workspaceId === workspace && summary.sessionId === identity.sessionId
      && summary.revision === revision && summary.state === state;
    if (revision === row.revision && (!valid || !provisional.has(row) || state !== row.state
      || runs.get(identity.sessionId)?.id !== identity.runId)) return view.sessions;
    const sessions = [...view.sessions];
    const updated = valid ? summary : { ...row, state, revision };
    if (!valid) provisional.add(updated);
    sessions[index] = updated;
    return sessions;
  };
  const select = async (id: string) => {
    const ticket = ++generation;
    const request: NonNullable<typeof reading> = { id };
    reading = request;
    publish({ phase: view.snapshot ? "ready" : "loading", error: null });
    try {
      // Prefer a newer full frame. Only unversioned partial events require another read.
      let snapshot: SessionSnapshot;
      do {
        request.retry = false;
        snapshot = await client.session(id);
        if (ticket !== generation) return;
      } while (request.retry);
      if (request.latest && request.latest.revision! >= (snapshot.revision ?? -1)) snapshot = request.latest;
      if (snapshot.identity.sessionId !== id || (workspace && snapshot.identity.workspaceId !== workspace)
        || !acceptRun(snapshot.identity, snapshot.state, snapshot.revision)) throw new Error("会话已变化，请重新读取后再操作。");
      publish({ selected: id, snapshot: reconcile(view.snapshot, snapshot), sessions: sessionsWithSnapshot(snapshot), draft: draft(id), phase: "ready" });
      persistence(() => storage?.setItem(selectionKey(workspace), id));
    } catch (error) {
      if (ticket === generation) {
        const target = view.sessions.find(session => session.sessionId === id)?.name ?? id;
        publish({ phase: view.snapshot ? "ready" : "error", error: {
          message: "切换会话“{0}”失败：{1}", values: [target, error instanceof Error ? error.message : String(error)],
        } });
      }
    } finally { if (reading === request) reading = undefined; }
  };
  const load = async () => {
    const ticket = ++generation;
    publish({ phase: "loading", error: null });
    try {
      const [sessions, preferences, identity] = await Promise.all([
        client.workspaces(), client.preferences(), client.identity(),
      ]);
      if (ticket !== generation) return;
      if (workspace !== identity.workspaceId) runs.clear();
      workspace = identity.workspaceId;
      const saved = view.selected ?? persistence(() => storage?.getItem(selectionKey(workspace)));
      publish({ sessions, preferences });
      const matching = sessions.filter(session => session.workspaceId === workspace);
      const retained = matching.find(session => session.sessionId === saved);
      const initial = matching.find(session => session.sessionId === identity.sessionId);
      const target = retained ?? (!initial?.archivedAt ? initial : matching.find(session => !session.archivedAt));
      await select(target?.sessionId ?? identity.sessionId);
      if (workspace === identity.workspaceId) void refreshMarket(false);
    } catch (error) {
      if (ticket === generation) { report(error); publish({ phase: "error" }); }
    }
  };
  let marketRequest = 0;
  const refreshMarket = async (explicit: boolean, failedOnly = false) => {
    const ticket = ++marketRequest, scope = workspace;
    publish({ marketError: null });
    try {
      const market = await (explicit && client.refreshMarket ? client.refreshMarket(failedOnly) : client.market());
      if (ticket === marketRequest && scope === workspace) publish({ market });
    } catch { if (ticket === marketRequest && scope === workspace) publish({ marketError: "行情获取失败，请重试。已有数据保留，请核对日期。" }); }
  };
  return {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect() {
      release?.();
      release = client.subscribe(event => {
        if (event.type === "connection") {
          if (event.connected) {
            // A restarted Host may resume from an earlier durable checkpoint.
            runs.clear();
            void load();
          }
          else publish({ phase: "error", error: event.error ?? "研究服务连接已中断，请重新连接。" });
          return;
        }
        if (event.type === "market") {
          if (event.identity.workspaceId === workspace) { marketRequest++; publish({ market: event.snapshot, marketError: null }); }
          return;
        }
        const { identity } = event;
        if (identity.workspaceId !== workspace) return;
        const snapshot = view.snapshot;
        const active = snapshot?.identity.sessionId === identity.sessionId && snapshot.identity.workspaceId === workspace;
        if (event.type === "snapshot") {
          const next = event.snapshot;
          if (next.identity.workspaceId !== workspace || next.identity.sessionId !== identity.sessionId ||
              next.identity.runId !== identity.runId || !Number.isSafeInteger(next.revision) ||
              (active && next.revision! < (snapshot.revision ?? -1))) return;
          const sessions = sessionsWithSnapshot(next);
          if (active && next.revision === snapshot.revision) {
            if (sessions !== view.sessions && identity.runId === snapshot.identity.runId && next.state === snapshot.state) publish({ sessions });
            return;
          }
          if ((!active && sessions === view.sessions) || !acceptRun(identity, next.state, next.revision)) return;
          if (reading?.id === identity.sessionId) reading.latest = next;
          if (active) publish({ snapshot: reconcile(snapshot, next), sessions });
          else publish({ sessions });
          return;
        }
        if (!active) return;
        if (event.type === "session-error") {
          if (identity.runId === snapshot.identity.runId) report(new Error(event.message));
          return;
        }
        const previousRun = snapshot.identity.runId;
        if (previousRun && identity.runId === null && event.type === "state") {
          report(new Error("收到缺少运行标识的状态，当前研究状态未改变。请重新连接以核对。"));
          return;
        }
        if (identity.runId !== previousRun && (event.type !== "state" || event.state !== "running")) return;
        if (event.type === "turn") {
          if (snapshot.state !== "running") return;
          const turns = [...snapshot.turns];
          const index = turns.findIndex(turn => turn.id === event.turn.id);
          if (index < 0) turns.push(event.turn);
          else turns[index] = reconcileTurn(turns[index]!, event.turn);
          if (reading?.id === identity.sessionId) reading.retry = true;
          publish({ snapshot: { ...snapshot, turns } });
        } else if (acceptRun(identity, event.state)) {
          if (reading?.id === identity.sessionId) reading.retry = true;
          publish({ snapshot: { ...snapshot, identity, state: event.state }, sessions: view.sessions.map(s =>
            s.workspaceId === workspace && s.sessionId === identity.sessionId ? { ...s, state: event.state } : s) });
        }
      });
      void load();
      return () => { generation++; marketRequest++; release?.(); release = undefined; };
    },
    load, select, refreshMarket: (failedOnly = false) => refreshMarket(true, failedOnly),
    setDraft(text: string) { if (view.selected) saveDraft(workspace, view.selected, text); },
    async create() {
      try { const session = await client.createSession(); workspace = session.workspaceId; publish({ sessions: await client.workspaces() }); await select(session.sessionId); }
      catch (error) { report(error); }
    },
    async rename(title: string) {
      const id = view.selected;
      const snapshot = view.snapshot;
      if (!id || !snapshot) throw new Error("请先选择会话。");
      try {
        await client.renameSession({ workspaceId: snapshot.identity.workspaceId, sessionId: id, expectedRevision: snapshot.revision ?? 0, title });
        publish({ sessions: await client.workspaces() });
        if (view.selected === id) await select(id);
      }
      catch (error) { report(error); throw error; }
    },
    async saveReport() {
      const snapshot = view.snapshot, id = view.selected, ticket = generation;
      if (!snapshot?.identity.runId || snapshot.state !== "settled" || !client.save) throw new Error("当前研究不能保存，请先完成研究并检查服务连接。");
      const prior = snapshot.output.artifacts.filter(a => a.id === `workbench-${id}`).at(-1);
      await client.save({ ...snapshot.identity, runId: snapshot.identity.runId, expectedRevision: snapshot.revision ?? 0, expectedArtifactRevision: prior?.sha256 ?? null });
      if (view.selected === id && generation === ticket) await select(id!);
    },
    async openReport(artifact: ArtifactSummary) {
      const snapshot = view.snapshot;
      if (!snapshot || !client.reload) throw new Error("当前连接无法读取保存的研究。");
      return client.reload({ workspaceId: snapshot.identity.workspaceId, sessionId: snapshot.identity.sessionId, artifactId: artifact.id, sha256: artifact.sha256 });
    },
    async reviewReport(artifact: ArtifactSummary, text: string) {
      const snapshot = view.snapshot, selected = view.selected, ticket = generation, scope = workspace;
      if (!snapshot || !client.review || !text.trim()) throw new Error("请填写复核问题并检查服务连接。");
      const result = await client.review({ workspaceId: snapshot.identity.workspaceId, sessionId: snapshot.identity.sessionId,
        artifactId: artifact.id, sha256: artifact.sha256, expectedRevision: snapshot.revision ?? 0, requestId: crypto.randomUUID(), text: text.trim() });
      try { const sessions = await client.workspaces(); if (workspace === scope && generation === ticket) publish({ sessions }); } catch { /* The review was accepted; reconnect can refresh the list. */ }
      if (workspace === scope && generation === ticket && view.selected === selected) { await select(result.sessionId); return view.selected === result.sessionId; }
      return false;
    },
    async continueRun() {
      const snapshot = view.snapshot, id = view.selected, ticket = generation;
      if (!snapshot?.identity.runId || !client.continue || snapshot.recovery?.acknowledgementRequired) throw new Error("请先核对中断的研究并检查服务连接。");
      await client.continue({ workspaceId: snapshot.identity.workspaceId, sessionId: snapshot.identity.sessionId, previousRunId: snapshot.identity.runId,
        expectedRevision: snapshot.revision ?? 0, requestId: crypto.randomUUID() });
      if (view.selected === id && generation === ticket) await select(id!);
    },
    async archiveSession(target: WorkspaceSummary, archived: boolean) {
      if (!client.archiveSession || target.workspaceId !== workspace || target.revision === undefined) throw new Error("当前服务不支持会话归档。");
      const result = await client.archiveSession({ workspaceId: target.workspaceId, sessionId: target.sessionId, expectedRevision: target.revision, archived });
      if (result.workspaceId === workspace && result.sessionId === target.sessionId) {
        publish({ sessions: view.sessions.map(session => session.sessionId === result.sessionId
          && (session.revision ?? -1) <= (result.revision ?? -1) ? result : session) });
      }
    },
    async deleteSession(target?: WorkspaceSummary) {
      const snapshot = view.snapshot, id = target?.sessionId ?? view.selected, ticket = generation, scope = workspace;
      const expectedRevision = target ? target.revision : snapshot?.revision ?? 0;
      if (!id || !client.deleteSession || expectedRevision === undefined ||
          (target ? target.workspaceId !== scope : !snapshot)) throw new Error("当前连接无法删除会话。");
      await client.deleteSession({ workspaceId: scope, sessionId: id, expectedRevision });
      // A different tab may have written a newer draft. Keep local drafts after deletion.
      if (workspace === scope) publish({ sessions: view.sessions.filter(session => session.sessionId !== id) });
      let sessions: readonly WorkspaceSummary[];
      try { sessions = await client.workspaces(); } catch { if (generation === ticket && view.selected === id) publish({ selected: null, snapshot: null, draft: "", sessions: view.sessions.filter(s => s.sessionId !== id) }); return; }
      if (workspace !== scope || generation !== ticket) return;
      publish({ sessions });
      if (view.selected !== id) return;
      const next = sessions.find(s => s.workspaceId === scope && !s.archivedAt);
      if (next) await select(next.sessionId);
      else { ++generation; publish({ selected: null, snapshot: null, draft: "", phase: "ready" }); }
    },
    async submit(text: string): Promise<boolean> {
      const snapshot = view.snapshot;
      if (!snapshot || snapshot.state === "running" || snapshot.recovery?.acknowledgementRequired) return false;
      const id = view.selected, scope = workspace;
      try {
        const request = { workspaceId: snapshot.identity.workspaceId, sessionId: snapshot.identity.sessionId,
          requestId: crypto.randomUUID(), expectedRevision: snapshot.revision ?? 0, text };
        if (snapshot.state === "needs_input" || (snapshot.state === "settled" && snapshot.identity.runId && client.followup)) {
          if (!client.followup || !snapshot.identity.runId) throw new Error("当前服务不能接收澄清回答，请重新连接。");
          await client.followup({ ...request, previousRunId: snapshot.identity.runId });
        } else await client.submit(request);
        if (id && drafts.get(draftKey(scope, id)) === text) {
          const key = draftKey(scope, id); drafts.set(key, "");
          persistence(() => { if (storage?.getItem(key) === text) storage.removeItem(key); });
          if (scope === workspace && view.selected === id) publish({ draft: "" });
        }
        if (view.selected === id) await select(snapshot.identity.sessionId);
        // Submission is already accepted: a metadata refresh failure cannot turn it into a retry.
        const summaryTicket = generation;
        try { const sessions = await client.workspaces(); if (workspace === scope && generation === summaryTicket) publish({ sessions }); } catch { /* Reconnect refreshes metadata. */ }
        return true;
      } catch (error) { if (view.selected === id) report(error); return false; }
    },
    async acknowledgeInterruption() {
      const id = view.selected, snapshot = view.snapshot, run = snapshot?.recovery?.runId;
      if (!run || !snapshot || !client.acknowledgeInterruption) return;
      try { await client.acknowledgeInterruption({ ...snapshot.identity, runId: run, expectedRevision: snapshot.revision ?? 0 }); if (view.selected === id) await select(id!); }
      catch (error) { if (view.selected === id) report(error); }
    },
    async cancel() {
      const id = view.selected;
      const run = view.snapshot?.identity.runId;
      if (!run || !view.snapshot) return;
      try { await client.cancel({ ...view.snapshot.identity, runId: run }); }
      catch (error) { if (view.selected === id) report(error); }
    },
    async preferences(preferences: Preferences) {
      publish({ error: null });
      try { await client.updatePreferences(preferences); publish({ preferences: await client.preferences() }); if (view.selected) await select(view.selected); await refreshMarket(false); }
      catch (error) { report(error); throw error; }
    },
    async refreshPreferences() { publish({ preferences: await client.preferences() }); await refreshMarket(false); },
    clearError: () => publish({ error: null }),
  };
}
