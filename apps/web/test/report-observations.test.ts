import { expect, test } from "bun:test";
import type { SavedResearch, Turn } from "../src/client/contract";
import { pinnedObservations } from "../src/components/ReportView";

const identity = { workspaceId: "workspace", sessionId: "session", runId: "original" };
const artifact = { id: "report", title: "Daily", version: 1, runId: identity.runId, sha256: "a".repeat(64), createdAt: "2026-10-01T00:00:00Z" };
const request = { ...identity, artifactId: artifact.id, sha256: artifact.sha256 };
const answer: Turn = {
  id: "original-assistant", role: "assistant", state: "settled", at: artifact.createdAt,
  blocks: [{ id: "prices", type: "genui", revision: 1, toolCallId: "daily" }],
  activity: [{ id: "daily", state: "completed", name: "history", marketCard: {
    kind: "history", symbol: "600000.SH", source: "synthetic", adjustment: "unadjusted", origin: "cache",
    rows: [null, 0].map((volume, index) => ({ date: "2026-10-0" + (index + 1), open: 11, high: 12, low: 9, close: 10, volume })),
  } }],
};
const record: SavedResearch = { identity, artifact, turns: [answer], evidence: [] };

test("report observations require the requested owner, run, saved revision and final turn", () => {
  const rows = pinnedObservations(record, artifact, request);
  expect(rows.map(row => [row.date, row.close, row.volume, row.source, row.basis])).toEqual([
    ["2026-10-01", 10, null, "synthetic", "unadjusted"],
    ["2026-10-02", 10, 0, "synthetic", "unadjusted"],
  ]);
  for (const change of [{ workspaceId: "other" }, { sessionId: "other" }, { artifactId: "other" }, { sha256: "b".repeat(64) }]) {
    expect(pinnedObservations(record, artifact, { ...request, ...change })).toEqual([]);
  }
  for (const change of [{ version: 2 }, { runId: "new" }, { runId: undefined }]) {
    expect(pinnedObservations({ ...record, artifact: { ...artifact, ...change } }, artifact, request)).toEqual([]);
  }
  expect(pinnedObservations(record, { ...artifact, runId: undefined }, request)).toEqual([]);
  expect(pinnedObservations({ ...record, turns: [answer, { ...answer, id: "new-assistant" }] }, artifact, request)).toEqual([]);
});

test("empty or failed historical reads cannot substitute a live or zero observation", () => {
  const failed: Turn = { ...answer, activity: [{ ...answer.activity![0]!, state: "failed" }] };
  for (const turns of [[], [failed], [{ ...answer, blocks: [], activity: [] }]]) {
    expect(pinnedObservations({ ...record, turns }, artifact, request)).toEqual([]);
  }
});
