import { afterEach, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkbenchSessionStore } from "../src/workbench-sessions.ts";
import { turnText } from "../../types/workbench.ts";
import type { WorkbenchSessionRecord } from "../../types/workbench-session.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "whyj-checkpoint-")); roots.push(root);
  const sessionId = randomUUID(), workspaceId = "test-workspace";
  const record: WorkbenchSessionRecord = { version: 3, workspaceId, sessionId, cwd: root, name: "研究", coreSessionId: null, runCount: 0, updatedAt: new Date().toISOString(),
    snapshot: { identity: { workspaceId, sessionId, runId: null }, revision: 0, state: "idle", turns: [], market: { refreshedAt: "", quotes: [], source: { provider: null, updatedAt: null, available: 0, total: 0 } },
      output: { conclusion: { statement: null, confidence: null, boundary: null, settled: false }, evidence: [], artifacts: [] } } };
  return { root, record, store: createWorkbenchSessionStore(root), file: join(root, sessionId + ".json") };
}
test("checkpoint replacement is revision checked; stale and duplicate creates preserve committed bytes", async () => {
  const { record, store, file } = fixture();
  const first = await store.save(record, null);
  const next = { ...record, name: "改名", snapshot: { ...record.snapshot, revision: 1 } };
  const second = await store.save(next, first), bytes = readFileSync(file);
  await expect(store.save(record, first)).rejects.toMatchObject({ code: "ESTORAGECONFLICT" });
  await expect(store.save(record, null)).rejects.toMatchObject({ code: "ESTORAGECONFLICT" });
  expect(readFileSync(file)).toEqual(bytes);
  expect(store.load(record.workspaceId, record.sessionId)).toMatchObject({ record: next, revision: second });
});

for (const state of ["cancelled", "failed", "settled", "needs_input"] as const) test(`${state} retains the acknowledgement requirement and ordered Markdown/GenUI blocks in v3`, async () => {
  const { record, store } = fixture(), first = await store.save(record, null), runId = randomUUID();
  const next: WorkbenchSessionRecord = { ...record, snapshot: { ...record.snapshot, revision: 1, state,
    identity: { ...record.snapshot.identity, runId }, recovery: { runId, unconfirmedTools: 1, acknowledgementRequired: true },
    turns: [{ id: runId + "-assistant", role: "assistant", state, at: record.updatedAt, blocks: [
      { id: "m0", revision: 4, type: "markdown", text: "前文" },
      { id: "g0", revision: 1, type: "genui", toolCallId: "quote" },
      { id: "m1", revision: 2, type: "markdown", text: "后文" },
    ], activity: [{ id: "quote", name: "fetch_snapshot", state: "failed", marketCard: { kind: "unavailable", label: "quote" } },
      { id: "pending", name: "write", state: "unconfirmed" }] }] } };
  await store.save(next, first);
  const loaded = store.load(record.workspaceId, record.sessionId).record;
  expect(loaded).toEqual(next);
  expect(turnText(loaded.snapshot.turns[0])).toBe("前文后文");
  expect(store.list(record.workspaceId)[0]?.header?.version).toBe(3);
});

for (const version of [1, 2, 3]) test(`v${version} text-only checkpoints cannot be read, overwritten or deleted even with a known hash`, async () => {
  const { record, store, file } = fixture(), { snapshot, ...metadata } = record;
  const { workspaceId, sessionId } = record, current = randomUUID();
  const header = { ...metadata, version, state: snapshot.state, runId: null, revision: 0 };
  const payload = JSON.stringify({ ...snapshot, turns: [{ id: "old", role: "user", state: "settled", at: record.updatedAt, text: "旧问答" }] });
  const digest = createHash("sha256").update(JSON.stringify(header) + "\n" + payload).digest("hex");
  const bytes = Buffer.from(JSON.stringify({ ...header, digest }) + "\n" + payload);
  writeFileSync(file, bytes);
  const revision = createHash("sha256").update(bytes).digest("hex");
  await store.save({ ...record, sessionId: current, snapshot: { ...snapshot, identity: { ...snapshot.identity, sessionId: current } } }, null);
  // Headers of damaged v3 records remain visible. Only old generations are omitted.
  const listed = store.list(workspaceId).map(item => item.sessionId);
  expect(listed.sort()).toEqual((version === 3 ? [sessionId, current] : [current]).sort());
  expect(store.load(workspaceId, current).record.version).toBe(3);
  expect(() => store.load(workspaceId, sessionId)).toThrow();
  await expect(store.save(record, revision)).rejects.toMatchObject({ code: "ESTORAGEFORMAT" });
  await expect(store.delete(workspaceId, sessionId, revision)).rejects.toMatchObject({ code: "ESTORAGEFORMAT" });
  expect(readFileSync(file)).toEqual(bytes);
});

test("metadata listing stays available for other sessions; corrupt and unknown files are never overwritten", async () => {
  const { record, store, file } = fixture(); const revision = await store.save(record, null);
  const original = readFileSync(file, "utf8");
  for (const invalid of [original.replace('"version":3', '"version":99'), original.replace('"name":"研究"', '"name":"伪造"'), "not json"]) {
    writeFileSync(file, invalid);
    expect(() => store.load(record.workspaceId, record.sessionId)).toThrow();
    await expect(store.save(record, revision)).rejects.toThrow();
    expect(readFileSync(file, "utf8")).toBe(invalid);
    expect(store.list(record.workspaceId)).toHaveLength(1);
  }
  const other = { ...record, sessionId: randomUUID(), snapshot: { ...record.snapshot, identity: { ...record.snapshot.identity, sessionId: "" } } };
  other.snapshot.identity.sessionId = other.sessionId;
  await store.save(other, null);
  expect(store.list(record.workspaceId).filter(item => item.header)).toHaveLength(1);
  expect(store.load(other.workspaceId, other.sessionId).record.name).toBe("研究");
});
test("listing does not load or validate a transcript payload; selected reads validate integrity and workspace", async () => {
  const { record, store, file } = fixture(); await store.save(record, null);
  const firstLine = readFileSync(file, "utf8").split("\n")[0]!;
  writeFileSync(file, firstLine + "\n" + "broken payload".repeat(100000));
  expect(store.list(record.workspaceId)[0]?.header?.sessionId).toBe(record.sessionId);
  expect(() => store.load(record.workspaceId, record.sessionId)).toThrow();
  expect(() => store.load("another-workspace", record.sessionId)).toThrow();
  expect(() => store.load(record.workspaceId, "../settings")).toThrow();
});

test("checkpoint deletion preserves concurrent revisions and corrupt bytes even with their known hash", async () => {
  const { record, store, file } = fixture();
  const first = await store.save(record, null);
  const next = { ...record, name: "另一客户端更新", snapshot: { ...record.snapshot, revision: 1 } };
  const second = await store.save(next, first), bytes = readFileSync(file);
  await expect(store.delete(record.workspaceId, record.sessionId, first)).rejects.toMatchObject({ code: "ESTORAGECONFLICT" });
  expect(readFileSync(file)).toEqual(bytes);
  writeFileSync(file, "damaged checkpoint");
  const damaged = createHash("sha256").update(readFileSync(file)).digest("hex");
  await expect(store.delete(record.workspaceId, record.sessionId, damaged)).rejects.toMatchObject({ code: "ESTORAGEFORMAT" });
  expect(readFileSync(file, "utf8")).toBe("damaged checkpoint");
  writeFileSync(file, bytes);
  await expect(store.delete("another-workspace", record.sessionId, second)).rejects.toMatchObject({ code: "ESTORAGEFORMAT" });
  await store.delete(record.workspaceId, record.sessionId, second);
  expect(existsSync(file)).toBe(false);
});
