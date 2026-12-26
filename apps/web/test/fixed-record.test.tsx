import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import type { ResearchTspDaily } from "../../../src/types/research-market-card";
import { TSP_DAILY_INDICATOR_FIELDS } from "../../../src/types/tsp-daily-indicators";
import type { SavedResearch, Turn } from "../src/client/contract";
import { FixedRecord, matchesRecord } from "../src/components/FixedRecord";
import { renderToStaticMarkup as render } from "./fixtures/render";

const identity = { workspaceId: "workspace", sessionId: "research", runId: "original" };
const artifact = { id: "daily", title: "日线", version: 1, runId: identity.runId, sha256: "a".repeat(64), createdAt: "2026-12-26T00:00:00Z" };
const question: Turn = { id: "question", role: "user", blocks: [], state: "settled", at: artifact.createdAt };

function answer(date: string, rsi: number | null, count: number): Turn {
  const values = Object.fromEntries(TSP_DAILY_INDICATOR_FIELDS.map(key => [key, key === "rsi_14" ? rsi : null])) as ResearchTspDaily["values"];
  const marketCard: ResearchTspDaily = { kind: "tsp-daily", symbol: "600519.SH", date, source: "tushare", adjustment: "none",
    firstDate: "2026-06-01", barCount: count, archiveRevision: "a".repeat(64), formulaRevision: "b".repeat(40), formulaVersion: 1, volumeUnit: "hand", values };
  return { ...question, id: date, role: "assistant", blocks: [{ id: "daily", type: "genui", revision: 1, toolCallId: "daily" }],
    activity: [{ id: "daily", state: "completed", name: "replay", marketCard }] };
}

const first = answer("2026-06-01", 0, 1);
const last = answer("2026-10-02", 61.930702, 90);
const sample: SavedResearch = { identity, artifact, turns: [question, first], evidence: [] };
const screen = (turns: Turn[]) => parseHTML(render(
  <FixedRecord saved={{ ...sample, turns }} onCopy={() => {}} onBack={() => {}} />,
)).document;

test("records are scoped to the exact workspace, session, run and saved artifact", () => {
  expect(matchesRecord(sample, artifact, identity)).toBe(true);
  for (const change of [{ id: "other" }, { version: 2 }, { sha256: "b".repeat(64) }, { runId: "next" }]) {
    expect(matchesRecord(sample, { ...artifact, ...change }, identity)).toBe(false);
  }
  expect(matchesRecord(sample, artifact, { ...identity, sessionId: "other" })).toBe(false);
  expect(matchesRecord(sample, artifact, { ...identity, workspaceId: "other" })).toBe(false);
});

test("the pinned date and first visible value come from the last saved question only", () => {
  const old = screen([question, first]);
  expect(old.querySelector("header")?.textContent).toContain("2026-06-01");
  expect(old.querySelector(".fixed-record-value strong")?.textContent).toBe("0");
  expect(old.querySelector(".fixed-record-value")?.textContent).toContain("初始值");
  const current = screen([question, first, { ...question, id: "second" }, last]);
  expect(current.querySelector("header")?.textContent).toContain("2026-10-02");
  expect(current.querySelector(".fixed-record-value strong")?.textContent).toBe("61.9307");
  expect(current.querySelector("details:not([open]) .turn-assistant")).not.toBeNull();
  expect(screen([question, answer("2026-06-01", null, 1)]).querySelector(".fixed-record-value strong")?.textContent).toBe("输入不足");
});

test("never borrow a number from an older answer, ambiguous calls or a missing snapshot", () => {
  for (const turns of [[question, first, { ...question, id: "second" }], [first, last],
    [{ ...first, activity: [...first.activity!, ...last.activity!] }], [{ ...first, blocks: [] }], []]) {
    expect(screen(turns).querySelector(".fixed-record-value")).toBeNull();
  }
  expect(screen([]).querySelector(".notice")?.textContent).toContain("没有对话记录");
});
