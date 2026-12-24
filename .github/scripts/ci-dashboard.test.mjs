import assert from "node:assert/strict";
import test from "node:test";
import { renderDashboard, renderReport } from "./ci-dashboard.mjs";

const row = {
  pr: 1088, repo: "yangjingo/WhyJ-Quant", branch: "web/refactor", changed: 3,
  base: "a".repeat(40), head: "b".repeat(40), tested: "c".repeat(40),
  category: "web", targets: "10100", level: "L1", mode: "shadow", signal: "pass",
  ciId: 22, ciAttempt: 1, desktopId: 23, desktopAttempt: 1, slowest: "Desktop required",
  ciSec: 401, desktopSec: 800, waitSec: 812, runnerSec: 1800, queueSec: 15,
  fastSec: 60, fullSec: 395, packCount: 1,
};

test("per-PR evidence distinguishes shadow timings from observed wait and links exact attempts", () => {
  const report = renderReport(row);
  for (const text of [row.branch, row.base, row.head, row.tested, "文档、Web", "站点、Quant、npm", "L1 Web", "全量对照",
    "15s | 401s | 800s | 812s | 30.0 | 1", "Desktop required", "快速任务 60s", "全量参考任务 395s",
    "用时少 84.8%", "Desktop 仍跑全量", "WhyJ-Quant/actions/runs/22/attempts/1", "WhyJ-Quant/actions/runs/23/attempts/1"]) {
    assert.ok(report.includes(text), text);
  }
  assert.match(renderReport({ ...row, signal: "suspect" }), /确认是否漏检/);
  assert.match(renderReport({ ...row, fastSec: 110, fullSec: 100 }), /用时多 10.0%/);
  for (const override of [{ signal: "failed" }, { mode: "full" }, { fullSec: 0 }, { fastSec: null }]) {
    assert.doesNotMatch(renderReport({ ...row, ...override }), /%/);
  }
});

test("incomplete reports avoid fabricated zeroes, Markdown injection and arbitrary URLs", () => {
  const input = "bugs/`|\n<!-- marker -->\n## heading";
  const text = renderReport({
    signal: "unpaired", mode: "unknown", category: "constructor", branch: input, reason: input,
    repo: "org/repo)[x](https://bad)", ciId: 1, ciAttempt: 2, desktopId: input, tested: input, waitSec: null,
  });
  assert.match(text, /未配对/);
  assert.match(text, /Tested —/);
  assert.doesNotMatch(text, /\n## heading|<!--|https:|undefined|null|0s|function Object/);
});

test("latest PR supersedes stale successes and only five eligible samples in one mode yield medians", () => {
  const samples = [800, 12, 701, 8, 399, 2].map((waitSec, i) => ({ ...row, pr: 50 - i, waitSec }));
  const latest = [
    { ...row, pr: 50, signal: "failed" }, { ...row, pr: 51, mode: "fast", fullSec: null },
    { ...row, pr: 52, signal: "unpaired" }, { ...row, pr: 53, signal: "suspect" },
    { ...row, pr: 54, signal: "incomplete" }, { ...row, pr: 55, signal: "cancelled" },
  ];
  const partial = renderDashboard([...latest, ...samples.slice(0, 5)]);
  assert.match(partial, /全量对照 \| 4\/5 \| —/);
  const text = renderDashboard([...latest, ...samples, { ...row, pr: 44, waitSec: 1 }]);
  assert.match(text, /通过 7 · 疑似漏检 1 · 失败 1 · 证据不足 1 · 取消 1 · 未配对 1/);
  assert.match(text, /全量对照 \| 5\/5 \| 60s \| 395s \| 12s \| 30.0 \| #49 #48 #47 #46 #45 \|/);
  assert.match(text, /仅快速 \| 1\/5 \| —/);
  assert.match(text, /最新 #50 · 失败/);
  assert.match(renderDashboard([]), /等待首个 PR/);
});

test("either workflow retry remains visible but cannot count toward first-attempt medians", () => {
  const samples = Array.from({ length: 5 }, (_, i) => ({ ...row, pr: i + 1 }));
  for (const attempt of [{ ciAttempt: 2 }, { desktopAttempt: 2 }]) {
    const retry = { ...samples[0], ...attempt };
    const text = renderDashboard([retry, ...samples]);
    assert.match(text, /5 个 PR · 通过 5/);
    assert.match(text, /第 2 次/);
    assert.match(text, /全量对照 \| 4\/5 \| —/);
    assert.match(text, /排除重跑/);
  }
});
