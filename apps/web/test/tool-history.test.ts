import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "./fixtures/render";
import { createElement } from "react";
import type { ToolActivity } from "../src/client/contract";
import { activitySummary, ToolHistory } from "../src/components/ToolHistory";
import { RunStatus } from "../src/components/RunStatus";
import { parseHTML } from "linkedom";

test("empty histories disappear and live tools keep input in folded details", () => {
  const turn = { id: "a", role: "assistant" as const, state: "running" as const, blocks: [], at: "2026-10-27" };
  expect(renderToStaticMarkup(createElement(ToolHistory, turn))).toBe("");
  const activity = [{ id: "call-1", name: "fetch_bars", title: "查询历史行情", context: "宁波华翔 · 日线", state: "running" as const }];
  const html = renderToStaticMarkup(createElement(ToolHistory, { ...turn, activity }));
  expect(html).toContain('<section class="process tool-history live-tools"');
  expect(html).toContain('class="tool-record-heading"');
  expect(html).toContain('<details class="tool-record-details"><summary>');
  expect(html).toContain("<dt>输入摘要</dt><dd>宁波华翔 · 日线</dd>");
  expect(html).toContain("调用标识");
  const settled = renderToStaticMarkup(createElement(ToolHistory, { ...turn, state: "settled", activity: [{ ...activity[0]!, state: "unconfirmed" }] }));
  expect(settled).toContain('<details class="process tool-history">');
  expect(settled).toContain("待核对");
});

test("mixed execution history keeps preparation, failure and unexecuted calls distinct", () => {
  const states: ToolActivity["state"][] = ["preparing", "running", "completed", "failed", "not-run"];
  const activity = states.map((state, index) => ({ id: String(index), name: "registered_tool", title: "计算持仓情景", state }));
  expect(activitySummary(activity)).toBe("执行中 1 · 准备中 1 · 已完成 1 · 未成功 1 · 未执行 1");
  const turn = { id: "a", role: "assistant" as const, state: "running" as const, blocks: [], at: "2026-10-26T09:00:00Z", activity };
  expect(renderToStaticMarkup(createElement(RunStatus, { turn }))).toContain("正在调用工具");
  expect(renderToStaticMarkup(createElement(RunStatus, { turn: { ...turn, activity: activity.slice(0, 1) } }))).toContain("准备调用工具");
  const html = renderToStaticMarkup(createElement(ToolHistory, turn));
  expect(html).toContain("计算持仓情景"); expect(html).toContain("工具尚未开始执行");
  expect(html).toContain("不代表研究结论已完成独立核验");
  expect(html).toContain("data-state=\"failed\""); expect(html).not.toContain("<details class=\"tool-record-details\" open");
});

test("every tool state keeps its meaning in live and folded history presentations", () => {
  const cases = [
    ["preparing", "准备中"], ["running", "执行中"], ["completed", "已完成"],
    ["failed", "未成功"], ["cancelled", "已停止"], ["not-run", "未执行"], ["unconfirmed", "待核对"],
  ] as const;
  for (const [state, label] of cases) for (const running of [true, false]) {
    const turn = { id: "a", role: "assistant" as const, state: running ? "running" as const : "settled" as const, blocks: [], at: "2026-10-27",
      activity: [{ id: "synthetic-call", name: "registered_tool", title: "受控工具", context: "假设输入", state }] };
    const html = renderToStaticMarkup(createElement(ToolHistory, turn));
    expect(html).toContain(`data-state="${state}"`); expect(html).toContain(label);
    expect(html).toContain(running ? 'class="process tool-history live-tools"' : '<details class="process tool-history">');
    if (state === "completed") expect(html).toContain("不代表研究结论已完成独立核验");
    if (state === "unconfirmed") expect(html).toContain("不能将此记录视为已成功或已取消");
  }
});


test("result details escape HTML, expose truncation and keep historical gaps honest", () => {
  const turn = { id: "a", role: "assistant" as const, state: "settled" as const, blocks: [], at: "2026-10-28",
    activity: [{ id: "call", name: "fetch_bars", state: "failed" as const, result: { text: "<script>evil()</script>\nprice: 0", capturedAt: "2026-10-28T01:00:00Z", truncated: true, omittedBlocks: 1 } }] };
  const html = renderToStaticMarkup(createElement(ToolHistory, { ...turn, onEvidence() {} }));
  expect(html).toContain("&lt;script&gt;"); expect(html).not.toContain("<script>");
  expect(html).toContain("仅保留前段"); expect(html).toContain("1 个非文本块"); expect(html).toContain("查看本会话研究证据");
  const old = renderToStaticMarkup(createElement(ToolHistory, { ...turn, activity: [{ id: "old", name: "fetch_bars", state: "completed" }] }));
  expect(old).toContain("未保存工具原始结果");
});

test("plain tools show a bounded excerpt and market tools keep only the original result in details", () => {
  const result = { text: `<script>${"x".repeat(250)}\nsecond line`, capturedAt: "2026-10-28T01:00:00Z", truncated: false, omittedBlocks: 0 };
  const activity: ToolActivity[] = [
    { id: "call", name: "registered_tool", context: "private inputs", state: "completed", result },
    { id: "bars", name: "fetch_bars", state: "completed", result: { ...result, text: "Daily bars" }, marketCard: {
      kind: "history", symbol: "SPY", source: "fixture", origin: "cache", adjustment: "unadjusted",
      rows: [{ date: "2026-10-27", open: 11, high: 22, low: 10, close: 21, volume: 0 }],
    } },
  ];
  const turn = { id: "a", role: "assistant" as const, at: result.capturedAt, state: "running" as const, blocks: [], activity };
  const html = renderToStaticMarkup(createElement(ToolHistory, turn));
  const [plain, market] = parseHTML(html).document.querySelectorAll(".tool-record");
  const excerpt = plain!.querySelector(".tool-excerpt")!;
  expect(excerpt.textContent).toContain("输出节选");
  expect(excerpt.innerHTML).toContain(`&lt;script&gt;${"x".repeat(192)}…`);
  expect(html).not.toContain("<script>");
  expect(excerpt.textContent).not.toContain("second line");
  expect(excerpt.textContent).not.toContain("private inputs");
  expect(plain!.querySelector("details pre")!.textContent).toBe(result.text);
  expect(market!.querySelector(".tool-excerpt")).toBeNull();
  expect(market!.textContent).not.toContain("SPY");
  expect(market!.querySelector("details pre")!.textContent).toBe("Daily bars");
});
