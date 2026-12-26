import { browserViewStorage, draftKey, selectionKey, type ViewStorage } from "./view-persistence";
import type { WatchlistEdit, ArtifactSummary, MarketSnapshot, Preferences, RunState, SessionSnapshot, Turn, WorkbenchClient, WorkspaceSummary } from "../client/contract";
import { isWorkspaceSummary } from "../client/contract";

type RecoveryAction = "acknowledge" | "continue";
const recoveryKey = ({ identity: { workspaceId, sessionId, runId } }: SessionSnapshot) => JSON.stringify([workspaceId, sessionId, runId]);

export interface ViewState {
  recoveryPending: RecoveryAction | null;
  recoveryError: string | null;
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
  if (!old || old.revision > next.revision || old.identity.workspaceId !== next.identity.workspaceId || old.identity.sessionId !== next.identity.sessionId
    || old.identity.runId !== next.identity.runId) return next;
  return { ...next, turns: byId(old.turns, next.turns, reconcileTurn) };
}

/** Projection owner only. Services/client own runs; views own drafts and selection. */
export function createWorkbenchStore(client: WorkbenchClient, storage: ViewStorage | undefined = client.mode === "host" ? browserViewStorage() : undefined) {
  let view: ViewState = {
    recoveryPending: null, recoveryError: null, phase: "loading", sessions: [], selected: null, snapshot: null, error: null, draft: "", storageWarning: null, market: null, marketError: null,
    preferences: { model: "", source: "none", portfolio: "" },
  };
  const listeners = new Set<() => void>();
  let generation = 0;
  let reading: { id: string; latest?: SessionSnapshot } | undefined;
  let release: (() => void) | undefined;
  const runs = new Map<string, { id: string | null; state: RunState; revision: number; retired: Set<string>; recoveryError?: string }>();
  const acceptRun = ({ identity: { sessionId, runId }, state, revision }: SessionSnapshot) => {
    const prior = runs.get(sessionId);
    if (prior && revision < prior.revision) return false;
    if (prior?.id && (!runId || prior.retired.has(runId) ||
      (prior.id === runId && prior.state !== "running" && prior.state !== "idle" && prior.state !== state))) return false;
    const retired = prior?.retired ?? new Set<string>();
    if (prior?.id && prior.id !== runId) retired.add(prior.id);
    // Returning to the same checkpoint must restore a late refusal, never another run's error.
    const recoveryError = prior?.id === runId && prior.revision === revision ? prior.recoveryError : undefined;
    runs.set(sessionId, { id: runId, state, revision, retired, recoveryError });
    return true;
  };
  const recoveryRequests = new Map<string, { action: RecoveryAction }>();
  const publish = (patch: Partial<ViewState>) => {
    view = { ...view, ...patch };
    const run = view.selected ? runs.get(view.selected) : undefined;
    view.recoveryError = run && view.phase === "ready" && run.id === view.snapshot?.identity.runId &&
      run.revision === view.snapshot.revision ? run.recoveryError ?? null : null;
    view.recoveryPending = view.snapshot && recoveryRequests.size ? recoveryRequests.get(recoveryKey(view.snapshot))?.action ?? null : null;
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
  const sessionsWithSnapshot = ({ identity, revision, state, summary }: SessionSnapshot) => {
    const index = view.sessions.findIndex(row => row.workspaceId === identity.workspaceId && row.sessionId === identity.sessionId);
    const row = view.sessions[index];
    if (!row || revision <= (row.revision ?? -1)) return view.sessions;
    const sessions = [...view.sessions];
    sessions[index] = isWorkspaceSummary(summary) && summary.workspaceId === identity.workspaceId && summary.sessionId === identity.sessionId
      && summary.revision === revision && summary.state === state ? summary : { ...row, state, revision };
    return sessions;
  };
  const select = async (id: string) => {
    const keepReady = !!view.snapshot && view.phase === "ready";
    const ticket = ++generation;
    const request: NonNullable<typeof reading> = { id };
    reading = request;
    publish({ phase: keepReady ? "ready" : "loading", error: null });
    try {
      const read = await client.session(id);
      if (ticket !== generation) return;
      const snapshot = request.latest && request.latest.revision >= read.revision ? request.latest : read;
      if (snapshot.identity.sessionId !== id || (workspace && snapshot.identity.workspaceId !== workspace)
        || !acceptRun(snapshot)) throw new Error("会话已变化，请重新读取后再操作。");
      publish({ selected: id, snapshot: reconcile(view.snapshot, snapshot), sessions: sessionsWithSnapshot(snapshot), draft: draft(id), phase: "ready" });
      persistence(() => storage?.setItem(selectionKey(workspace), id));
    } catch (error) {
      if (ticket === generation) {
        const target = view.sessions.find(session => session.sessionId === id)?.name ?? id;
        publish({ phase: keepReady ? "ready" : "error", error: {
          message: "切换会话“{0}”失败：{1}", values: [target, error instanceof Error ? error.message : String(error)],
        } });
      }
    } finally { if (reading === request) reading = undefined; }
  };
  const load = async () => {
    const selectedRun = view.selected ? runs.get(view.selected) : undefined;
    if (selectedRun) delete selectedRun.recoveryError;
    const ticket = ++generation;
    publish({ phase: "loading", error: null });
    try {
      const [sessions, preferences, identity] = await Promise.all([
        client.workspaces(), client.preferences(), client.identity(),
      ]);
      if (ticket !== generation) return;
      if (workspace !== identity.workspaceId) {
        recoveryRequests.clear();
        runs.clear(); resetMarket();
        if (workspace) publish({ selected: null, snapshot: null, draft: "", market: null });
      }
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
  const recover = async (action: RecoveryAction, snapshot: SessionSnapshot | null) => {
    if (!snapshot?.identity.runId || snapshot !== view.snapshot || view.phase !== "ready" || view.recoveryPending || reading) return false;
    const { workspaceId, sessionId, runId } = snapshot.identity;
    const key = recoveryKey(snapshot);
    const run = runs.get(sessionId);
    if (!run || run.id !== runId || run.revision !== snapshot.revision) return false;
    const current = () => view.snapshot && recoveryKey(view.snapshot) === key;
    const request = { action };
    const active = () => current() && recoveryRequests.get(key) === request && view.phase === "ready";
    const confirmedReview = () => !!active() && !reading && !view.recoveryError &&
      view.snapshot?.recovery?.runId === runId && view.snapshot.recovery.acknowledgementRequired === false;
    recoveryRequests.set(key, request);
    delete run.recoveryError;
    publish({});
    try {
      const expectedRevision = snapshot.revision;
      if (action === "continue") {
        if (!client.continue || snapshot.recovery?.acknowledgementRequired || !["cancelled", "failed", "interrupted"].includes(snapshot.state)) return false;
        const accepted = await client.continue({ workspaceId, sessionId, previousRunId: runId, expectedRevision, requestId: crypto.randomUUID() });
        if (!active()) return true;
        const next = await client.session(sessionId);
        if (!active()) return true;
        if (accepted.sessionId !== sessionId || next.identity.workspaceId !== workspaceId || next.identity.sessionId !== sessionId ||
          !accepted.runId || accepted.runId === runId || next.identity.runId !== accepted.runId || next.revision <= expectedRevision || !acceptRun(next))
          throw new Error("会话已变化，请重新读取后再操作。");
        publish({ snapshot: reconcile(view.snapshot, next), sessions: sessionsWithSnapshot(next) });
        return true;
      }
      if (!snapshot.recovery?.acknowledgementRequired || snapshot.recovery.runId !== runId || !client.acknowledgeInterruption) return false;
      await client.acknowledgeInterruption({ workspaceId, sessionId, runId, expectedRevision });
      // A failed switch leaves the same run selected. Refresh only its projection
      // without taking the selection ticket, changing drafts or clearing switch errors.
      if (!active()) return false;
      if (view.snapshot?.recovery?.acknowledgementRequired) {
        const confirmed = await client.session(sessionId);
        if (!active()) return false;
        // A newer Host event can confirm the review while this read is in flight.
        if (view.snapshot?.recovery?.acknowledgementRequired) {
          if (recoveryKey(confirmed) !== key || confirmed.recovery?.runId !== runId ||
            confirmed.revision <= expectedRevision || confirmed.recovery.acknowledgementRequired !== false || !acceptRun(confirmed))
            throw new Error("尚未收到核对结果，请重新读取会话。草稿已保留。");
          publish({ snapshot: reconcile(view.snapshot, confirmed), sessions: sessionsWithSnapshot(confirmed) });
        }
      }
      return confirmedReview();
    } catch (error) {
      if (action === "acknowledge" && confirmedReview()) return true;
      const owner = runs.get(sessionId);
      if (recoveryRequests.get(key) === request && workspace === workspaceId && owner?.id === runId && owner.revision === snapshot.revision)
        owner.recoveryError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      if (recoveryRequests.get(key) === request) {
        recoveryRequests.delete(key);
        if (current()) publish({});
      }
    }
  };
  let marketRequest = 0, marketSequence = -1, marketConnection = 0;
  const resetMarket = () => { marketConnection++; marketSequence = -1; };
  const acceptMarket = (market: MarketSnapshot) => {
    if (market.sequence !== undefined && market.sequence < marketSequence) return;
    marketSequence = market.sequence ?? -1;
    marketRequest++;
    publish({ market, marketError: null });
  };
  const refreshMarket = async (explicit: boolean, failedOnly = false) => {
    const ticket = ++marketRequest, scope = workspace, connection = marketConnection;
    publish({ marketError: null });
    try {
      const market = await (explicit && client.refreshMarket ? client.refreshMarket(failedOnly) : client.market());
      // An older SSE frame can arrive after a newer RPC was issued. Prefer Host order
      // when both carry a sequence; retain request order for legacy snapshots.
      const newer = marketSequence >= 0 && market.sequence !== undefined && market.sequence > marketSequence;
      if (connection === marketConnection && scope === workspace && (ticket === marketRequest || newer)) acceptMarket(market);
    } catch { if (connection === marketConnection && ticket === marketRequest && scope === workspace) publish({ marketError: "行情获取失败，请重试。已有数据保留，请核对日期。" }); }
  };
  return {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect() {
      release?.();
      release = client.subscribe(event => {
        if (event.type === "connection") {
          resetMarket();
          if (event.connected) {
            // A restarted Host may resume from an earlier durable checkpoint.
            recoveryRequests.clear();
            runs.clear();
            void load();
          }
          else {
            // A pre-disconnect read must never re-enable actions against a stale run.
            generation++;
            recoveryRequests.clear();
            reading = undefined;
            publish({ phase: "error", error: event.error ?? "研究服务连接已中断，请重新连接。" });
          }
          return;
        }
        if (event.type === "market") {
          if (event.identity.workspaceId === workspace) acceptMarket(event.snapshot);
          return;
        }
        const { identity } = event;
        if (identity.workspaceId !== workspace) return;
        const snapshot = view.snapshot;
        const active = snapshot?.identity.sessionId === identity.sessionId && snapshot.identity.workspaceId === workspace;
        if (event.type === "session-error") {
          if (active && identity.runId === snapshot.identity.runId) report(new Error(event.message));
          return;
        }
        const next = event.snapshot;
        if (next.identity.workspaceId !== workspace || next.identity.sessionId !== identity.sessionId ||
            next.identity.runId !== identity.runId || !Number.isSafeInteger(next.revision) ||
            (active && next.revision <= snapshot.revision)) return;
        if (active && snapshot.identity.runId && identity.runId === null) {
          report(new Error("收到缺少运行标识的状态，当前研究状态未改变。请重新连接以核对。"));
          return;
        }
        const sessions = sessionsWithSnapshot(next);
        if ((!active && sessions === view.sessions) || !acceptRun(next)) return;
        if (reading?.id === identity.sessionId) reading.latest = next;
        if (active) publish({ snapshot: reconcile(snapshot, next), sessions });
        else publish({ sessions });
      });
      void load();
      return () => { generation++; resetMarket(); release?.(); release = undefined; };
    },
    load, select, refreshMarket: (failedOnly = false) => refreshMarket(true, failedOnly),
    async editWatchlist(input: WatchlistEdit) {
      if (view.phase !== "ready") throw new Error("研究服务连接已中断，请重新连接。");
      if (!client.editWatchlist || input.workspaceId !== workspace) throw new Error("当前服务不支持修改观察组。");
      const connection = marketConnection;
      const current = () => input.workspaceId === workspace && connection === marketConnection;
      const receipt = await client.editWatchlist(input).finally(() => current() ? refreshMarket(false) : undefined);
      if (!current() || input.action === "select" && view.market?.watchlist?.activeId !== input.groupId)
        throw new Error("观察组已变化，请重新核对分组后再操作。");
      return receipt;
    },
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
        await client.renameSession({ workspaceId: snapshot.identity.workspaceId, sessionId: id, expectedRevision: snapshot.revision, title });
        publish({ sessions: await client.workspaces() });
        if (view.selected === id) await select(id);
      }
      catch (error) { report(error); throw error; }
    },
    async saveReport() {
      const snapshot = view.snapshot, id = view.selected, ticket = generation;
      if (!snapshot?.identity.runId || snapshot.state !== "settled" || !client.save) throw new Error("当前研究不能保存，请先完成研究并检查服务连接。");
      const prior = snapshot.output.artifacts.filter(a => a.id === `workbench-${id}`).at(-1);
      await client.save({ ...snapshot.identity, runId: snapshot.identity.runId, expectedRevision: snapshot.revision, expectedArtifactRevision: prior?.sha256 ?? null });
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
        artifactId: artifact.id, sha256: artifact.sha256, expectedRevision: snapshot.revision, requestId: crypto.randomUUID(), text: text.trim() });
      try { const sessions = await client.workspaces(); if (workspace === scope && generation === ticket) publish({ sessions }); } catch { /* The review was accepted; reconnect can refresh the list. */ }
      if (workspace === scope && generation === ticket && view.selected === selected) { await select(result.sessionId); return view.selected === result.sessionId; }
      return false;
    },
    continueRun: (snapshot = view.snapshot) => recover("continue", snapshot),
    acknowledgeInterruption: (snapshot = view.snapshot) => recover("acknowledge", snapshot),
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
      if (!snapshot || view.phase !== "ready" || view.recoveryPending || snapshot.state === "running" || snapshot.recovery?.acknowledgementRequired) return false;
      const id = view.selected, scope = workspace, ticket = generation;
      try {
        const request = { workspaceId: snapshot.identity.workspaceId, sessionId: snapshot.identity.sessionId,
          requestId: crypto.randomUUID(), expectedRevision: snapshot.revision, text };
        if (snapshot.state === "needs_input" || (snapshot.state === "settled" && snapshot.identity.runId && client.followup)) {
          if (!client.followup || !snapshot.identity.runId) throw new Error("当前服务不能接收澄清回答，请重新连接。");
          await client.followup({ ...request, previousRunId: snapshot.identity.runId });
        } else await client.submit(request);
        if (id && drafts.get(draftKey(scope, id)) === text) {
          const key = draftKey(scope, id); drafts.set(key, "");
          persistence(() => { if (storage?.getItem(key) === text) storage.removeItem(key); });
          if (scope === workspace && view.selected === id) publish({ draft: "" });
        }
        if (view.selected === id && generation === ticket) await select(snapshot.identity.sessionId);
        // Submission is already accepted: a metadata refresh failure cannot turn it into a retry.
        const summaryTicket = generation;
        try { const sessions = await client.workspaces(); if (workspace === scope && generation === summaryTicket) publish({ sessions }); } catch { /* Reconnect refreshes metadata. */ }
        return true;
      } catch (error) { if (view.selected === id && generation === ticket) report(error); return false; }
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
