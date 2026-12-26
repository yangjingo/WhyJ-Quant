import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "./fixtures/render";
import { markdownBlocks, type SessionSnapshot, type ToolActivity } from "../src/client/contract";
import { Transcript } from "../src/components/Research";
import { ResearchDialog } from "../src/components/ResearchDialog";
import { createDemoClient } from "./fixtures/demo-client";

const noop = () => {};
function transcript(snapshot: SessionSnapshot) {
  const callbacks = { onSuggestion: noop, onReport: noop, actions: { evidence: noop, open: noop, expand: noop, changeView: noop } };
  return <Transcript snapshot={snapshot} positions={new Map()} views={{}} {...callbacks} />;
}
function dialog(snapshot: SessionSnapshot, page: "evidence" | "conclusion" = "evidence") {
  return <ResearchDialog page={page} setPage={noop} snapshot={snapshot} title="synthetic" onClose={noop}
    canSave={false} canOpen={false} canReview={false} onSave={async () => {}} onReview={async () => {}}
    onOpen={async () => { throw new Error("Not available in this fixture"); }} />;
}

const failed: ToolActivity = { id: "failed-call", name: "fetch_snapshot", state: "failed",
  result: { text: "error <script>bad()</script>", truncated: false, omittedBlocks: 0, capturedAt: "2026-10-28T01:00:00Z" } };
const completed: ToolActivity = { id: "old-call", name: "fetch_bars", state: "completed" };
async function session(activity: ToolActivity[]): Promise<SessionSnapshot> {
  const base = await createDemoClient().session("empty");
  return { ...base, state: "settled", turns: [{ id: "turn", role: "assistant", state: "settled",
    blocks: markdownBlocks("answer"), at: "2026-10-28", activity }] };
}

test("tool-only sessions expose evidence even without a report or saved sources", async () => {
  const snapshot = await session([failed, completed]);
  const entry = renderToStaticMarkup(transcript(snapshot));
  expect(entry).toContain("查看证据");
  expect(entry).toContain("无来源记录");
  expect(entry).toContain("工具成功 1/2");
  expect(entry).not.toContain("0/0");
  const html = renderToStaticMarkup(dialog(snapshot));
  expect(html).toContain("工具返回记录 1 / 2"); expect(html).toContain("未成功"); expect(html).toContain("未保存工具原始结果");
  expect(html).toContain("&lt;script&gt;"); expect(html).not.toContain("<script>"); expect(html).toContain("failed-call");
});

test("session and dialog count available sources and successful tools independently of saved output", async () => {
  const base = await session([failed, { ...completed, result: { ...failed.result!, text: "0.00 CNY" } }]);
  const snapshot: SessionSnapshot = { ...base, turns: [...base.turns, { ...base.turns[0]!, id: "next",
    activity: [{ id: "paused", name: "fetch_quote", state: "unconfirmed" }] }],
    output: { ...base.output, evidence: [
      { id: "a", label: "AAA", available: true, source: "Daily", asOf: "2026-10-22" },
      { id: "b", label: "BBB", available: false, source: null, asOf: " " },
    ] } };
  for (const view of [transcript(snapshot), dialog(snapshot, "conclusion"), dialog(snapshot)]) {
    const html = renderToStaticMarkup(view);
    expect(html).toContain("可用来源 1/2");
    expect(html).toContain("工具成功 1/3");
    const english = renderToStaticMarkup(view, "en");
    expect(english).toContain("Available sources 1/2");
    expect(english).toContain("Tools succeeded 1/3");
  }
  const html = renderToStaticMarkup(dialog(snapshot));
  expect(html).toContain("0.00 CNY");
  expect(html).toContain("2026-10-22");
  expect(html).toContain("数据日期</dt><dd>未提供");
  expect(html).toContain("缺失");
});

test("a recorded conclusion without evidence explains the gap, while a new session stays quiet", async () => {
  const empty = await createDemoClient().session("empty");
  expect(renderToStaticMarkup(transcript(empty))).not.toContain("查看证据");
  const base = await session([]);
  const snapshot = { ...base, output: { ...base.output, conclusion: { ...base.output.conclusion, statement: "Unverified" } } };
  for (const view of [transcript(snapshot), dialog(snapshot)]) {
    const html = renderToStaticMarkup(view);
    expect(html).toContain("无来源记录");
    expect(html).not.toContain("0/0");
    expect(html).not.toContain("工具成功");
  }
});

test("source-only sessions preserve the report entry and zero successes stay distinct from missing records", async () => {
  const sample = await createDemoClient().session("sample");
  const html = renderToStaticMarkup(transcript(sample));
  expect(html).toContain("可用来源 2/3");
  expect(html).toContain("研究报告");
  expect(html).not.toContain("工具成功");
  const failedOnly = await session([failed]);
  expect(renderToStaticMarkup(transcript(failedOnly))).toContain("工具成功 0/1");
});
