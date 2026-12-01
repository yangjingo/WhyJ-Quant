import { chineseText, type Translate } from "./i18n";
import type { RunState, SessionSnapshot } from "./client/contract";

export const runLabels: Record<RunState, string> = {
  idle: "尚未开始", running: "研究进行中", needs_input: "等待补充信息", settled: "本轮已结束", failed: "本轮失败", cancelled: "已停止", interrupted: "意外中断",
};

export const confidenceLabels = { low: "低", medium: "中", high: "高" } as const;

/** Text submission never doubles as a command to cancel an existing run. */
export function canSubmitText(text: string, running: boolean, disabled: boolean, pending: boolean, composing: boolean) {
  return !!text.trim() && !running && !disabled && !pending && !composing;
}

export function researchSummary(title: string, snapshot: SessionSnapshot, t: Translate = chineseText): string {
  const { output } = snapshot;
  return [
    "# " + title,
    t("> 当前界面的研究摘要，不是不可变报告原文件。"),
    t("## 结论"), output.conclusion.statement ?? t("暂无已发布结论。"),
    t("## 观察条件"), output.conclusion.boundary ?? t("尚未提供观察条件。"),
    t("## 证据目录"),
    ...output.evidence.map(e => t("- {0}｜{1}｜来源：{2}｜日期：{3}｜ID：{4}", [e.label, e.available ? t("已记录") : t("缺失"), e.source ?? t("未提供"), e.asOf ?? t("未提供"), e.id])),
    t("## 报告版本"),
    ...output.artifacts.map(a => `- v${a.version} ${a.title}｜${a.createdAt}｜SHA-256：${a.sha256}`),
  ].join("\n\n") + "\n";
}
