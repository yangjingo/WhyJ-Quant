import { expect, test } from "bun:test";
import { isWorkbenchSnapshot, turnText, type SessionSnapshot, type ToolActivity, type WorkbenchEvent } from "../src/client/contract";
import { createWorkbenchStore } from "../src/state/workbench-store";
import { createDemoClient } from "./fixtures/demo-client";

test("a full snapshot fills skipped completions by ID and reconnect reuses unchanged blocks, cards and turns", async () => {
  const base = createDemoClient(), initial = await base.session("sample");
  const identity = { ...initial.identity, runId: "run" };
  const a = { id: "m0", revision: 1, type: "markdown", text: "A" } as const;
  const c = { ...a, id: "m2", text: "C" };
  const b = { id: "gB", revision: 1, type: "genui", toolCallId: "B" } as const;
  const d = { ...b, id: "gD", toolCallId: "D" };
  const call: ToolActivity = { id: "B", name: "fetch_snapshot", state: "running" };
  const finished: ToolActivity = { ...call, state: "completed", marketCard: { kind: "unavailable", label: "quote" } };
  const last = { ...finished, id: "D" };
  const turn = { ...initial.turns[1]!, state: "running" as const, blocks: [a, c, d], activity: [call, last] };
  let saved: SessionSnapshot = { ...initial, identity, state: "running", revision: 3, turns: [initial.turns[0]!, turn] };
  let emit!: (event: WorkbenchEvent) => void;
  const store = createWorkbenchStore({ ...base, session: async () => structuredClone(saved),
    subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load();
    const turns = () => store.getSnapshot().snapshot!.turns;
    const before = turns();
    expect(isWorkbenchSnapshot(saved)).toBe(true);
    // D finished first. Revision 4 completed B and was coalesced before delivery.
    const complete = { ...turn, blocks: [a, b, c, d], activity: [finished, last] };
    saved = { ...saved, revision: 5, turns: [before[0]!, complete] };
    expect(isWorkbenchSnapshot(saved)).toBe(true);
    emit({ type: "snapshot", identity, snapshot: structuredClone(saved) });
    const result = turns(), answer = result[1]!;
    expect(answer.blocks.map(block => block.id)).toEqual(["m0", "gB", "m2", "gD"]);
    expect(turnText(answer)).toBe("AC");
    expect(result[0]).toBe(before[0]);
    for (const [i, j] of [[0, 0], [2, 1], [3, 2]] as const) expect(answer.blocks[i]).toBe(before[1]!.blocks[j]);
    expect(answer.activity![0]).not.toBe(before[1]!.activity![0]);
    expect(answer.activity![1]).toBe(before[1]!.activity![1]);
    await store.load();
    expect(turns()).toBe(result);
    saved = { ...saved, revision: 6, turns: [before[0]!, { ...complete,
      blocks: [a, { ...b, revision: 2 }, c, d], activity: [{ ...finished, marketCard: { kind: "unavailable", label: "history" } }, last] }] };
    emit({ type: "snapshot", identity, snapshot: structuredClone(saved) });
    expect(turns()[1]!.activity![0]!.marketCard).toEqual({ kind: "unavailable", label: "history" });
    expect(turns()[1]!.blocks[1]).not.toBe(answer.blocks[1]);
    expect(turns()[1]!.blocks[2]).toBe(answer.blocks[2]);
    expect(turns()[1]!.activity![1]!.marketCard).toBe(answer.activity![1]!.marketCard);
  } finally { detach(); }
});

test("stale, foreign and retired snapshots cannot publish summaries, including after switching sessions", async () => {
  const base = createDemoClient(), initial = await base.session("sample");
  const row = (await base.workspaces())[0]!;
  const frame = (revision: number, runId: string, state: SessionSnapshot["state"], name = "updated") => {
    const identity = { ...initial.identity, runId };
    const summary = { ...row, state, revision, name };
    return { type: "snapshot", identity, snapshot: { ...initial, identity, state, revision, summary } } as const;
  };
  let emit!: (event: WorkbenchEvent) => void;
  const store = createWorkbenchStore({ ...base, subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load();
    store.setDraft("own draft");
    emit(frame(1, "old", "running"));
    emit(frame(2, "old", "cancelled"));
    const cancelled = store.getSnapshot();
    emit(frame(2, "old", "cancelled", "duplicate"));
    emit(frame(1, "old", "running"));
    emit(frame(3, "old", "settled", "late"));
    const foreign = frame(3, "other", "running");
    emit({ ...foreign, identity: { ...foreign.identity, workspaceId: "foreign" } });
    expect(store.getSnapshot()).toBe(cancelled);
    emit(frame(4, "new", "running"));
    const active = store.getSnapshot();
    emit(frame(5, "old", "cancelled", "retired"));
    expect(store.getSnapshot()).toBe(active);
    await store.select("empty");
    store.setDraft("other draft");
    const other = store.getSnapshot();
    emit(frame(6, "old", "cancelled", "retired"));
    expect(store.getSnapshot()).toBe(other);
    emit(frame(7, "new", "settled", "finished"));
    const completed = store.getSnapshot();
    expect(completed.sessions[0]).toMatchObject({ state: "settled", name: "finished", revision: 7 });
    expect(completed.sessions[1]).toBe(other.sessions[1]);
    expect(completed.snapshot).toBe(other.snapshot);
    expect(completed.draft).toBe("other draft");
    emit(frame(8, "new", "running", "revived"));
    expect(store.getSnapshot()).toBe(completed);
  } finally { detach(); }
});

test("a newer full snapshot wins during selection without repeating the read on every frame", async () => {
  const base = createDemoClient(), target = await base.session("empty");
  let emit!: (event: WorkbenchEvent) => void, finish!: (snapshot: SessionSnapshot) => void, reads = 0;
  const stale = new Promise<SessionSnapshot>(resolve => { finish = resolve; });
  const store = createWorkbenchStore({ ...base,
    async session(id) { if (id !== "empty") return base.session(id); reads++; return stale; },
    subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load();
    store.setDraft("still here");
    const switching = store.select("empty");
    const identity = { ...target.identity, runId: "first" };
    for (const revision of [3, 4]) emit({ type: "snapshot", identity, snapshot: { ...target, identity, state: "running", revision } });
    expect(store.getSnapshot()).toMatchObject({ selected: "sample", draft: "still here" });
    finish({ ...target, revision: 2 });
    await switching;
    expect(reads).toBe(1);
    expect(store.getSnapshot()).toMatchObject({ selected: "empty", draft: "", snapshot: { identity, revision: 4 } });
    await store.select("sample");
    expect(store.getSnapshot().draft).toBe("still here");
  } finally { detach(); }
});

test("only a newer revision enriches an active or background row and preserves unchanged turns", async () => {
  const base = createDemoClient(), initial = await base.session("sample"), row = (await base.workspaces())[0]!;
  const identity = { ...initial.identity, runId: "current" };
  let emit!: (event: WorkbenchEvent) => void;
  const store = createWorkbenchStore({ ...base, subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load();
    for (const revision of [3, 5]) {
      if (revision === 5) await store.select("empty");
      const snapshot = { ...initial, identity, revision, state: "running" as const };
      const summary = { ...row, state: snapshot.state, revision, code: "ABC" + revision };
      emit({ type: "snapshot", identity, snapshot });
      const before = store.getSnapshot();
      const late = { ...identity, runId: "elsewhere" };
      emit({ type: "snapshot", identity: late, snapshot: { ...snapshot, identity: late, summary } });
      expect(store.getSnapshot()).toBe(before);
      emit({ type: "snapshot", identity, snapshot: { ...snapshot, summary } });
      expect(store.getSnapshot()).toBe(before);
      const committed = { ...summary, revision: revision + 1 };
      emit({ type: "snapshot", identity, snapshot: { ...snapshot, revision: committed.revision, summary: committed } });
      expect(store.getSnapshot().sessions[0]).toEqual(committed);
      expect(store.getSnapshot().snapshot?.turns).toBe(before.snapshot?.turns);
      if (revision === 5) expect(store.getSnapshot().snapshot).toBe(before.snapshot);
      const enriched = store.getSnapshot();
      emit({ type: "snapshot", identity, snapshot: { ...snapshot, revision: committed.revision, summary: { ...committed, code: "duplicate" } } });
      expect(store.getSnapshot()).toBe(enriched);
    }
  } finally { detach(); }
});

test("reconnecting after Host restart accepts an interrupted checkpoint behind the last live frame", async () => {
  const base = createDemoClient(), initial = await base.session("sample");
  const identity = { ...initial.identity, runId: "lost" };
  let emit!: (event: WorkbenchEvent) => void, saved: SessionSnapshot = { ...initial, identity, state: "running", revision: 10 };
  const store = createWorkbenchStore({ ...base, session: async () => saved,
    subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load();
    store.setDraft("kept");
    emit({ type: "connection", connected: false });
    saved = { ...saved, revision: 8, state: "interrupted", recovery: { runId: "lost", acknowledgementRequired: true, unconfirmedTools: 1 } };
    emit({ type: "connection", connected: true });
    await Bun.sleep(0);
    expect(store.getSnapshot()).toMatchObject({ draft: "kept", error: null, snapshot: { state: "interrupted", revision: 8 } });
    emit({ type: "snapshot", identity, snapshot: { ...saved, state: "running", revision: 11 } });
    expect(store.getSnapshot().snapshot!.state).toBe("interrupted");
  } finally { detach(); }
});

test("market sequence keeps footer and quotes together across late events and resets on Host reconnect", async () => {
  const base = createDemoClient(), identity = await base.identity(), market = await base.market();
  const state = (activeId: string, sequence: number) => ({ ...market, sequence,
    watchlist: { activeId, revision: "r" + sequence, groups: [{ id: activeId, name: activeId }] },
    quotes: [{ code: activeId, name: activeId, value: 1, change: 0, group: "watchlist" as const }] });
  let emit!: (event: WorkbenchEvent) => void;
  const store = createWorkbenchStore({ ...base, market: async () => state("A", 1),
    subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load();
    emit({ type: "market", identity, snapshot: state("C", 3) });
    emit({ type: "market", identity, snapshot: state("B", 2) });
    emit({ type: "market", identity: { ...identity, workspaceId: "other" }, snapshot: state("D", 4) });
    expect(store.getSnapshot().market).toEqual(state("C", 3));
    emit({ type: "connection", connected: true });
    await Bun.sleep(0);
    expect(store.getSnapshot().market).toEqual(state("A", 1));
  } finally { detach(); }
});

test("a newer watchlist RPC beats older events only within the same Host connection", async () => {
  const base = createDemoClient(), identity = await base.identity(), market = await base.market();
  const state = (activeId: string, sequence: number) => ({ ...market, sequence,
    watchlist: { activeId, revision: "r" + sequence, groups: [{ id: "A", name: "A" }, { id: "B", name: "B" }] },
    quotes: [{ code: activeId, name: activeId, value: 1, change: 0, group: "watchlist" as const }] });
  const reading = Promise.withResolvers<void>(), selected = Promise.withResolvers<ReturnType<typeof state>>();
  const oldHost = Promise.withResolvers<ReturnType<typeof state>>();
  let emit!: (event: WorkbenchEvent) => void, switching = false;
  const store = createWorkbenchStore({ ...base,
    market: async () => {
      if (!switching) return state("A", 1);
      reading.resolve(); return selected.promise;
    },
    refreshMarket: () => oldHost.promise,
    editWatchlist: async () => ({ revision: "r3", added: [] }),
    subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load();
    switching = true;
    const edit = store.editWatchlist({ action: "select", workspaceId: identity.workspaceId, groupId: "B", revision: "r1" });
    await reading.promise;
    emit({ type: "market", identity, snapshot: state("A", 2) });
    selected.resolve(state("B", 3));
    await edit;
    expect(store.getSnapshot().market).toEqual(state("B", 3));
    const late = store.refreshMarket();
    switching = false;
    emit({ type: "connection", connected: false });
    emit({ type: "connection", connected: true });
    await Bun.sleep(0);
    oldHost.resolve(state("B", 99)); await late;
    expect(store.getSnapshot().market).toEqual(state("A", 1));
  } finally { detach(); }
});

test("a disconnected view cannot mutate the watchlist through a still reachable RPC", async () => {
  const base = createDemoClient(), identity = await base.identity();
  let emit!: (event: WorkbenchEvent) => void, edits = 0;
  const store = createWorkbenchStore({ ...base,
    editWatchlist: async () => { edits++; return { revision: "r2", added: [] }; },
    subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load(); store.setDraft("离线草稿");
    emit({ type: "connection", connected: false });
    const prior = store.getSnapshot().market;
    await expect(store.editWatchlist({ action: "select", workspaceId: identity.workspaceId, groupId: "B", revision: "r1" }))
      .rejects.toThrow("请重新连接");
    expect(edits).toBe(0);
    expect(store.getSnapshot()).toMatchObject({ phase: "error", draft: "离线草稿", market: prior });
  } finally { detach(); }
});
