import { expect, test } from "bun:test";
import { createDemoClient } from "./fixtures/demo-client";
import { createWorkbenchStore } from "../src/state/workbench-store";
import type { ArtifactSummary, SessionSnapshot, WorkbenchClient, WorkbenchEvent } from "../src/client/contract";

const artifact: ArtifactSummary = { id: "workbench-sample", title: "固定记录", version: 2, sha256: "abc", createdAt: "2026-10-29", runId: "run" };
async function settled(base: WorkbenchClient): Promise<SessionSnapshot> {
  const snapshot = await base.session("sample");
  return { ...snapshot, identity: { ...snapshot.identity, runId: "run" }, revision: 8, state: "settled", output: { ...snapshot.output, artifacts: [artifact] } };
}

test("save uses the observed session and report revisions and preserves conflict errors", async () => {
  const base = createDemoClient(), snapshot = await settled(base); let calls = 0;
  const client: WorkbenchClient = { ...base, session: async () => snapshot, save: async request => {
    calls++; expect(request).toEqual({ ...snapshot.identity, runId: "run", expectedRevision: 8, expectedArtifactRevision: "abc" });
    throw new Error("版本冲突");
  } };
  const store = createWorkbenchStore(client); await store.load(); store.setDraft("保留草稿");
  await expect(store.saveReport()).rejects.toThrow("版本冲突");
  expect(calls).toBe(1); expect(store.getSnapshot().draft).toBe("保留草稿");
});

test("a delayed review never changes a newer session selection", async () => {
  const base = createDemoClient(), snapshot = await settled(base); let finish!: () => void;
  const client: WorkbenchClient = { ...base, session: async id => id === "sample" ? snapshot : base.session(id), review: async request => {
    expect(request).toMatchObject({ sessionId: "sample", artifactId: artifact.id, sha256: artifact.sha256, expectedRevision: 8, text: "重新检查" });
    await new Promise<void>(resolve => { finish = resolve; }); return { sessionId: "review", runId: "new" };
  } };
  const store = createWorkbenchStore(client); await store.load();
  const review = store.reviewReport(artifact, "重新检查"); await store.select("empty"); finish(); await review;
  expect(store.getSnapshot().selected).toBe("empty");
});

test("delete sends the observed revision and leaves another session and its draft selected", async () => {
  const base = createDemoClient(), snapshot = await settled(base); let finish!: () => void;
  const client: WorkbenchClient = { ...base, session: async id => id === "sample" ? snapshot : base.session(id), deleteSession: async request => {
    expect(request).toEqual({ workspaceId: snapshot.identity.workspaceId, sessionId: "sample", expectedRevision: 8 });
    await new Promise<void>(resolve => { finish = resolve; });
  } };
  const store = createWorkbenchStore(client); await store.load();
  const deletion = store.deleteSession(); await store.select("empty"); store.setDraft("其他会话的草稿"); finish(); await deletion;
  expect(store.getSnapshot()).toMatchObject({ selected: "empty", draft: "其他会话的草稿" });
  expect(store.getSnapshot().sessions.some(session => session.sessionId === "sample")).toBe(false);
});

test("a background completion updates the action revision without switching sessions", async () => {
  const base = createDemoClient(), completed = await settled(base);
  let emit!: (event: WorkbenchEvent) => void;
  const client: WorkbenchClient = { ...base, session: async id => id === "sample" ? { ...completed, revision: 7, state: "running" } : base.session(id),
    subscribe(listener) { emit = listener; return () => {}; } };
  const store = createWorkbenchStore(client), disconnect = store.connect();
  try {
    await store.load();
    await store.select("empty");
    store.setDraft("Keep this draft");
    const row = () => store.getSnapshot().sessions.find(session => session.sessionId === "sample");
    expect(row()).toMatchObject({ state: "running", revision: 7 });
    emit({ type: "snapshot", identity: completed.identity, snapshot: completed });
    expect(row()).toMatchObject({ state: "settled", revision: 8 });
    emit({ type: "snapshot", identity: completed.identity, snapshot: { ...completed, state: "running", revision: 7 } });
    expect(row()).toMatchObject({ state: "settled", revision: 8 });
    expect(store.getSnapshot()).toMatchObject({ selected: "empty", draft: "Keep this draft" });
  } finally { disconnect(); }
});

test("reopening a session refreshes its row from the observed snapshot", async () => {
  const base = createDemoClient(), completed = await settled(base);
  let observed: SessionSnapshot = { ...completed, revision: 7, state: "running" };
  const client: WorkbenchClient = { ...base, session: async id => id === "sample" ? observed : base.session(id),
    workspaces: async () => (await base.workspaces()).map(session => session.sessionId === "sample" ? { ...session, revision: 7, state: "running" } : session) };
  const store = createWorkbenchStore(client);
  await store.load();
  await store.select("empty");
  observed = completed;
  await store.select("sample");
  expect(store.getSnapshot().sessions.find(session => session.sessionId === "sample")).toMatchObject({ state: "settled", revision: 8 });
});

test("continue identifies the prior interrupted run without consuming the draft", async () => {
  const base = createDemoClient(), initial = await settled(base);
  const snapshot: SessionSnapshot = { ...initial, state: "cancelled" };
  const client: WorkbenchClient = { ...base, session: async () => snapshot, continue: async request => {
    expect(request).toMatchObject({ workspaceId: snapshot.identity.workspaceId, sessionId: "sample", previousRunId: "run", expectedRevision: 8 });
    expect(request.requestId).toBeTruthy(); return { sessionId: "sample", runId: "next" };
  } };
  const store = createWorkbenchStore(client); await store.load(); store.setDraft("待发送"); await store.continueRun();
  expect(store.getSnapshot().draft).toBe("待发送");
});
