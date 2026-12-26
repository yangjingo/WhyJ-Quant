import { expect, test } from "bun:test";
import type { SessionSnapshot, WorkbenchClient, WorkbenchEvent } from "../src/client/contract";
import { createWorkbenchStore } from "../src/state/workbench-store";
import { createDemoClient } from "./fixtures/demo-client";

async function interrupted() {
  const base = createDemoClient(), prior = await base.session("sample");
  const snapshot: SessionSnapshot = { ...prior, identity: { ...prior.identity, runId: "old" }, state: "interrupted", revision: 8,
    recovery: { runId: "old", unconfirmedTools: 0, acknowledgementRequired: true } };
  const reviewed = { ...snapshot, revision: 9, recovery: { ...snapshot.recovery!, acknowledgementRequired: false } };
  return { base, snapshot, reviewed };
}

test("a failed or stale review cannot release the draft, and confirmation is separate from continuation", async () => {
  const { base, snapshot, reviewed } = await interrupted();
  let saved = snapshot, reviews = 0, prompts = 0;
  const requests: unknown[] = [];
  const store = createWorkbenchStore({ ...base, session: async () => saved,
    submit: async () => { prompts++; throw new Error("unexpected prompt"); },
    acknowledgeInterruption: async () => {
      if (++reviews === 1) throw new Error("conflict");
      saved = reviews === 2 ? { ...reviewed, revision: 8 } : reviewed;
    },
    continue: async request => { requests.push(request); throw new Error("unsafe to resume"); },
  });
  await store.load(); store.setDraft("草稿");
  for (const error of ["conflict", "尚未收到核对结果，请重新读取会话。草稿已保留。"]) {
    expect(await store.acknowledgeInterruption()).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ draft: "草稿", recoveryError: error, recoveryPending: null, snapshot });
    expect(await store.submit("草稿")).toBe(false);
    await store.continueRun();
  }
  expect(await store.acknowledgeInterruption()).toBe(true);
  expect(store.getSnapshot()).toMatchObject({ draft: "草稿", error: null, snapshot: reviewed });
  expect(requests).toEqual([]);
  await store.continueRun();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ sessionId: "sample", previousRunId: "old", expectedRevision: 9 });
  expect(requests[0]).not.toHaveProperty("text");
  expect(store.getSnapshot()).toMatchObject({ draft: "草稿", recoveryError: "unsafe to resume", recoveryPending: null });
  expect(prompts).toBe(0);
});

test("a late confirmation cannot supersede a selection still loading or touch the other draft", async () => {
  const { base, snapshot, reviewed } = await interrupted();
  const ack = Promise.withResolvers<void>(), next = Promise.withResolvers<SessionSnapshot>();
  let saved = snapshot, attempts = 0;
  const store = createWorkbenchStore({ ...base, session: async id => id === "empty" ? next.promise : saved,
    acknowledgeInterruption: async () => { attempts++; await ack.promise; saved = reviewed; } });
  await store.load(); store.setDraft("A");
  const before = store.getSnapshot().snapshot;
  const pending = store.acknowledgeInterruption(before);
  expect(store.getSnapshot().recoveryPending).toBe("acknowledge");
  expect(await store.acknowledgeInterruption(before)).toBe(false);
  const switching = store.select("empty");
  ack.resolve(); expect(await pending).toBe(false);
  next.resolve(await base.session("empty")); await switching;
  store.setDraft("B");
  expect(await store.acknowledgeInterruption(before)).toBe(false);
  expect(store.getSnapshot()).toMatchObject({ selected: "empty", draft: "B", error: null, recoveryError: null, recoveryPending: null });
  await store.select("sample");
  expect(store.getSnapshot()).toMatchObject({ draft: "A", snapshot: reviewed });
  expect(attempts).toBe(1);
});

test("disconnect invalidates stale reads and late review failures without releasing a fresh request", async () => {
  const { base, snapshot, reviewed } = await interrupted();
  let emit!: (event: WorkbenchEvent) => void, saved = snapshot, reviews = 0;
  const old = Promise.withResolvers<void>(), retry = Promise.withResolvers<void>(), slow = Promise.withResolvers<SessionSnapshot>();
  const client: WorkbenchClient = { ...base, session: async id => id === "empty" ? slow.promise : saved,
    acknowledgeInterruption: async () => { await (++reviews === 1 ? old.promise : retry.promise); saved = reviewed; },
    subscribe(listener) { emit = listener; return () => {}; } };
  const store = createWorkbenchStore(client), detach = store.connect();
  try {
    await store.load(); store.setDraft("原稿");
    const first = store.acknowledgeInterruption(), reading = store.select("empty");
    emit({ type: "connection", connected: false });
    slow.resolve(await base.session("empty")); await reading;
    expect(store.getSnapshot()).toMatchObject({ phase: "error", draft: "原稿", selected: "sample" });
    store.setDraft("离线修改");
    expect(await store.acknowledgeInterruption()).toBe(false);
    emit({ type: "connection", connected: true }); await Bun.sleep(0);
    expect(store.getSnapshot()).toMatchObject({ phase: "ready", draft: "离线修改", error: null });
    expect(reviews).toBe(1);
    const second = store.acknowledgeInterruption();
    old.reject(new Error("late failure")); await first;
    expect(store.getSnapshot()).toMatchObject({ recoveryPending: "acknowledge", error: null, recoveryError: null, draft: "离线修改" });
    emit({ type: "snapshot", identity: reviewed.identity, snapshot: reviewed });
    expect(await store.submit("离线修改")).toBe(false);
    retry.resolve(); expect(await second).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ snapshot: reviewed, recoveryPending: null, draft: "离线修改" });
  } finally { detach(); }
});

test("a late continuation failure stays with its own session and cannot run twice", async () => {
  const { base, reviewed } = await interrupted();
  let starts = 0;
  const failure = Promise.withResolvers<never>();
  const store = createWorkbenchStore({ ...base, session: async id => id === "sample" ? reviewed : base.session(id),
    continue: async () => { starts++; return failure.promise; } });
  await store.load(); store.setDraft("A");
  const pending = store.continueRun();
  await store.continueRun();
  expect(await store.submit("A")).toBe(false);
  await store.select("empty"); store.setDraft("B");
  failure.reject(new Error("failed")); await pending;
  expect(starts).toBe(1);
  expect(store.getSnapshot()).toMatchObject({ selected: "empty", draft: "B", error: null, recoveryError: null, recoveryPending: null });
  await store.select("sample");
  expect(store.getSnapshot()).toMatchObject({ draft: "A", recoveryError: "failed", recoveryPending: null });
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ draft: "A", recoveryError: null });
  expect(starts).toBe(1);
});

for (const failFirst of [true, false]) test(`a failed switch ${failFirst ? "before" : "after"} review confirmation preserves its error and refreshes only A`, async () => {
  const { base, snapshot, reviewed } = await interrupted();
  const ack = Promise.withResolvers<void>(), next = Promise.withResolvers<SessionSnapshot>();
  let saved = snapshot, attempts = 0;
  const store = createWorkbenchStore({ ...base, session: async id => id === "empty" ? next.promise : saved,
    acknowledgeInterruption: async () => { attempts++; await ack.promise; saved = reviewed; } });
  await store.load(); store.setDraft("A");
  const pending = store.acknowledgeInterruption(), switching = store.select("empty");
  if (failFirst) { next.reject(new Error("offline")); await switching; }
  ack.resolve(); expect(await pending).toBe(failFirst);
  if (!failFirst) { next.reject(new Error("offline")); await switching; }
  expect(store.getSnapshot()).toMatchObject({ selected: "sample", draft: "A", snapshot: reviewed,
    recoveryPending: null, recoveryError: null, error: { values: [expect.any(String), "offline"] } });
  expect(attempts).toBe(1);
});

test("a review fallback read completing after the switch cannot redirect the new session", async () => {
  const { base, snapshot, reviewed } = await interrupted();
  const late = Promise.withResolvers<SessionSnapshot>(), reading = Promise.withResolvers<void>();
  let loaded = false;
  const store = createWorkbenchStore({ ...base, session: async id => {
    if (id !== "sample") return base.session(id);
    if (!loaded) { loaded = true; return snapshot; }
    reading.resolve(); return late.promise;
  }, acknowledgeInterruption: async () => {} });
  await store.load(); store.setDraft("A");
  const pending = store.acknowledgeInterruption();
  await reading.promise; await store.select("empty"); store.setDraft("B");
  late.resolve(reviewed); expect(await pending).toBe(false);
  expect(store.getSnapshot()).toMatchObject({ selected: "empty", draft: "B", error: null, recoveryError: null });
});

test("a failed switch and failed review keep both recovery paths visible", async () => {
  const { base, snapshot } = await interrupted();
  const next = Promise.withResolvers<SessionSnapshot>();
  const store = createWorkbenchStore({ ...base, session: async id => id === "empty" ? next.promise : snapshot,
    acknowledgeInterruption: async () => { throw new Error("check again"); } });
  await store.load(); store.setDraft("原稿");
  const review = store.acknowledgeInterruption(), selection = store.select("empty");
  expect(await review).toBe(false);
  next.reject(new Error("offline")); await selection;
  expect(store.getSnapshot()).toMatchObject({ draft: "原稿", recoveryError: "check again",
    error: { values: [expect.any(String), "offline"] }, snapshot });
});

test("a valid Host confirmation restores focus even if the fallback read fails", async () => {
  const { base, snapshot, reviewed } = await interrupted();
  const read = Promise.withResolvers<void>(), late = Promise.withResolvers<SessionSnapshot>();
  let loaded = false, emit!: (event: WorkbenchEvent) => void;
  const store = createWorkbenchStore({ ...base, session: async () => {
    if (!loaded) { loaded = true; return snapshot; }
    read.resolve(); return late.promise;
  }, acknowledgeInterruption: async () => {}, subscribe(listener) { emit = listener; return () => {}; } });
  const detach = store.connect();
  try {
    await store.load(); store.setDraft("原稿");
    const pending = store.acknowledgeInterruption(); await read.promise;
    emit({ type: "snapshot", identity: reviewed.identity, snapshot: reviewed });
    late.reject(new Error("offline"));
    expect(await pending).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ draft: "原稿", recoveryError: null, snapshot: reviewed });
  } finally { detach(); }
});

test("a refused continuation stays actionable after a failed switch until the run changes", async () => {
  const { base, reviewed } = await interrupted();
  const failure = Promise.withResolvers<never>();
  let saved: SessionSnapshot = reviewed;
  const store = createWorkbenchStore({ ...base, session: async id => {
    if (id !== "sample") throw new Error("cannot switch");
    return saved;
  }, continue: async () => failure.promise });
  await store.load(); store.setDraft("A");
  const pending = store.continueRun();
  await store.select("empty");
  failure.reject(new Error("refused")); await pending;
  expect(store.getSnapshot()).toMatchObject({ selected: "sample", draft: "A", recoveryError: "refused",
    error: { values: [expect.any(String), "cannot switch"] } });
  saved = { ...reviewed, identity: { ...reviewed.identity, runId: "next" }, revision: 10, recovery: undefined, state: "running" };
  await store.select("sample");
  expect(store.getSnapshot()).toMatchObject({ draft: "A", recoveryError: null, recoveryPending: null, snapshot: saved });
});

test("returning to a run before a continuation fails still shows its own error", async () => {
  const { base, reviewed } = await interrupted();
  const failure = Promise.withResolvers<never>();
  const store = createWorkbenchStore({ ...base, session: async id => id === "sample" ? reviewed : base.session(id),
    continue: async () => failure.promise });
  await store.load(); store.setDraft("A");
  const pending = store.continueRun();
  await store.select("empty"); store.setDraft("B"); await store.select("sample");
  failure.reject(new Error("check status")); await pending;
  expect(store.getSnapshot()).toMatchObject({ draft: "A", recoveryError: "check status" });
  await store.select("empty");
  expect(store.getSnapshot()).toMatchObject({ draft: "B", recoveryError: null });
});

test("a continued run can refresh its own view without overtaking a pending session switch", async () => {
  const { base, reviewed } = await interrupted();
  const next = Promise.withResolvers<SessionSnapshot>();
  const running: SessionSnapshot = { ...reviewed, identity: { ...reviewed.identity, runId: "next" }, revision: 10, recovery: undefined, state: "running" };
  let saved: SessionSnapshot = reviewed;
  const store = createWorkbenchStore({ ...base, session: async id => id === "sample" ? saved : next.promise,
    continue: async () => { saved = running; return { sessionId: "sample", runId: "next" }; } });
  await store.load(); store.setDraft("A");
  const pending = store.continueRun(), selection = store.select("empty");
  await pending;
  next.reject(new Error("cannot switch")); await selection;
  expect(store.getSnapshot()).toMatchObject({ selected: "sample", draft: "A", recoveryError: null,
    error: { values: [expect.any(String), "cannot switch"] }, snapshot: running });
});
