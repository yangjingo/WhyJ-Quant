const categories = {
  docs: "L0 文档", site: "L0 站点", web: "L1 Web", quant: "L1 Quant",
  npm: "L1 npm", mixed: "L1 混合", cross: "L2 跨端", full: "L3 全量",
};
const modes = { shadow: "全量对照", fast: "仅快速", full: "全量" };
const rules = {
  L0: "仅文档或静态站点",
  L1: "命中已核准的模块路径，合并各模块检查",
  L2: "涉及共享或平台代码，保留全量检查",
  L3: "涉及全局输入、未知路径或不完整变更，保留全量检查",
};
const signals = {
  pass: "通过", suspect: "疑似漏检", failed: "失败",
  incomplete: "证据不足", cancelled: "取消", unpaired: "未配对",
};
const validId = value => Number.isSafeInteger(value) && value > 0;
const measured = value => Number.isFinite(value) && value >= 0;
const seconds = value => measured(value) ? Math.round(value) + "s" : "—";
const minutes = value => measured(value) ? (value / 60).toFixed(1) : "—";
const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value) ? "`" + value + "`" : "—";
const label = (names, key) => typeof key === "string" && Object.hasOwn(names, key) ? names[key] : "未知";

// Branches, job names and diagnostics can contain Markdown or invisible direction controls.
function literal(value) {
  if (typeof value !== "string" || !value.trim()) return "—";
  return "`" + value.slice(0, 180).replace(/[\p{C}\p{Zl}\p{Zp}`|<>]/gu, "�") + "`";
}

function run(row, name, id, attempt) {
  if (!validId(id) || !validId(attempt) || typeof row.repo !== "string" || !/^[\w-]+\/[\w.-]+$/.test(row.repo)) return name + " —";
  return `[${name} · 第 ${attempt} 次](https://github.com/${row.repo}/actions/runs/${id}/attempts/${attempt})`;
}

function runs(row) {
  return run(row, "CI", row.ciId, row.ciAttempt) + " · " + run(row, "Desktop", row.desktopId, row.desktopAttempt);
}

export function renderReport(row) {
  const names = ["文档", "站点", "Web", "Quant", "npm"];
  const targets = names.filter((_, i) => row.targets?.[i] === "1");
  const omitted = names.filter((_, i) => row.targets?.[i] === "0");
  const lines = [
    `### 分级 CI · PR #${validId(row.pr) ? row.pr : "—"} · ${label(signals, row.signal)}`,
    "",
    `${literal(row.branch)} · ${measured(row.changed) ? row.changed : "—"} 个文件 · ${label(categories, row.category)} · ${label(modes, row.mode)}`,
    "",
    `${label(rules, row.level)}。检查目标为 ${targets.join("、") || "—"}。 ${runs(row)}`,
    "",
    "| 初始排队 | 主 CI | Desktop | 双门禁等待 | Runner 分钟 | 打包次数 | 最慢任务 |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    `| ${seconds(row.queueSec)} | ${seconds(row.ciSec)} | ${seconds(row.desktopSec)} | ${seconds(row.waitSec)} | ${minutes(row.runnerSec)} | ${measured(row.packCount) ? row.packCount : "—"} | ${literal(row.slowest)} |`,
    "",
    `从 CI 规划开始，快速任务 ${seconds(row.fastSec)}，全量参考任务 ${seconds(row.fullSec)}。双门禁等待不含初始排队。`,
  ];
  if (omitted.length) lines.push("快速路径未选择的目标组为 " + omitted.join("、") + "。");
  if (row.mode === "shadow") {
    if (row.signal === "pass" && measured(row.fastSec) && measured(row.fullSec) && row.fullSec > 0) {
      const delta = 100 * (row.fastSec - row.fullSec) / row.fullSec;
      lines.push(`主 CI 快速路径比全量参考用时${delta > 0 ? "多" : "少"} ${Math.abs(delta).toFixed(1)}%。`);
    }
    lines.push("对照期间 Desktop 仍跑全量。快速任务耗时不能代表启用后的合入等待。");
  }
  if (row.signal === "suspect") lines.push("快速任务通过、全量参考失败。请检查失败日志，确认是否漏检。");
  else if (row.signal !== "pass" && row.reason) lines.push("", literal(row.reason));
  if (row.ciAttempt > 1 || row.desktopAttempt > 1) lines.push("重跑可能复用原任务，本次不计入耗时样本。");
  lines.push("", `- Base ${sha(row.base)}`, `- Head ${sha(row.head)}`, `- Tested ${sha(row.tested)}`);
  if (validId(row.pr)) lines.push("", "查看分级验收进度 #1087，具体路径匹配记录见 CI 的 plan 摘要。");
  return lines.join("\n");
}

function median(rows, key) {
  const values = rows.map(row => row[key]);
  return values.length === 5 && values.every(measured) ? values.sort((a, b) => a - b)[2] : null;
}

export function renderDashboard(rows) {
  // Input is newest first. A failed retry supersedes an older green revision of the same PR.
  const latest = new Map();
  for (const row of rows) {
    if (validId(row?.pr) && !latest.has(row.pr)) latest.set(row.pr, row);
  }
  const all = [...latest.values()];
  const newest = all[0];
  const clean = all.filter(row => row.signal === "pass" && measured(row.waitSec) &&
    row.ciAttempt === 1 && row.desktopAttempt === 1);
  const counts = Object.entries(signals).map(([key, name]) => `${name} ${all.filter(row => row.signal === key).length}`);
  const lines = [
    "### 分级 CI 验收进度",
    "",
    `${all.length} 个 PR · ${counts.join(" · ")}`,
    "",
    newest ? `最新 #${newest.pr} · ${label(signals, newest.signal)} · 双门禁等待 ${seconds(newest.waitSec)} · ${runs(newest)}` : "等待首个 PR。",
    "",
    "| 范围 | 模式 | 样本 | 快速 | 全量参考 | 双门禁等待 | Runner 分钟 | 样本 PR |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const [key, category] of Object.entries(categories)) {
    const group = clean.filter(row => row.category === key);
    const active = Object.keys(modes).filter(mode => group.some(row => row.mode === mode));
    if (!active.length) lines.push(`| ${category} | — | 0/5 | — | — | — | — | — |`);
    for (const mode of active) {
      const sample = group.filter(row => row.mode === mode).slice(0, 5);
      const ids = sample.map(row => "#" + row.pr).join(" ");
      lines.push(`| ${category} | ${modes[mode]} | ${sample.length}/5 | ${seconds(median(sample, "fastSec"))} | ${seconds(median(sample, "fullSec"))} | ${seconds(median(sample, "waitSec"))} | ${minutes(median(sample, "runnerSec"))} | ${ids} |`);
    }
  }
  const attention = all.filter(row => row.signal !== "pass").slice(0, 5);
  if (attention.length) lines.push("", "待复核 " + attention.map(row => `#${row.pr} ${label(signals, row.signal)}`).join(" · "));
  lines.push("",
    "每个 PR 只取最新结果。排除重跑后，同类同模式最近 5 个首次通过样本齐全才显示中位数。双门禁等待不含初始排队。",
    "主 CI 从规划起计时。快速路径为 fast，全量参考取 Linux 和 Windows 三片中最后完成的任务。对照期间 Desktop 仍跑全量，需独立验证轻量路径和漏检风险。",
    "目标为 L0 基础检查 ≤1 分钟，文档、站点和纯 Web ≤3 分钟，独立模块 ≤5 分钟，L2、L3 ≤10 分钟。");
  return lines.join("\n");
}
