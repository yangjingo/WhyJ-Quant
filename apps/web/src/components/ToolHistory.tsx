import { memo } from "react";
import { chineseText, toolContext, useText, type Translate } from "../i18n";
import type { ToolActivity, Turn } from "../client/contract";
import { ToolResult } from "./ToolResult";
import { Icon } from "./UI";

export const toolStateLabels: Record<ToolActivity["state"], string> = {
  preparing: "准备中", running: "执行中", completed: "已完成", failed: "未成功", cancelled: "已停止", "not-run": "未执行", unconfirmed: "待核对",
};
export function activitySummary(items: readonly ToolActivity[], t: Translate = chineseText): string {
  const order = ["running", "preparing", "unconfirmed", "completed", "failed", "cancelled", "not-run"] as const;
  const counts = new Map<ToolActivity["state"], number>();
  for (const { state } of items) counts.set(state, (counts.get(state) ?? 0) + 1);
  return order.filter(state => counts.has(state)).map(state => `${t(toolStateLabels[state])} ${counts.get(state)}`).join(" · ");
}
const details: Record<ToolActivity["state"], [icon: string, explanation: string]> = {
  unconfirmed: ["info", "服务在执行期间中断，结果尚未确认。请核对本地记录，不能将此记录视为已成功或已取消。"],
  preparing: ["clock", "正在准备调用参数，工具尚未开始执行。"],
  running: ["wrench", "工具正在执行，结果返回后会更新这条记录。"],
  completed: ["check", "工具已返回结果；这不代表研究结论已完成独立核验。"],
  failed: ["circle-alert", "工具未成功返回。请核对输入或数据来源，不能将此记录作为成功证据。"],
  cancelled: ["square", "本次执行已停止。继续研究前请核对已返回的内容。"],
  "not-run": ["x", "准备过程已结束，此工具未开始执行。"],
};
const ToolRecord = memo(function ToolRecord({ item }: { item: ToolActivity }) {
  const t = useText();
  const [icon, explanation] = details[item.state];
  const line = !item.marketCard && item.result?.text.trimStart().split(/\r?\n/, 1)[0]?.trimEnd();
  const excerpt = line && Array.from(line);
  return <li className="tool-record" data-state={item.state}>
    <div className="tool-record-heading">
      <span className="tool-record-title">{item.title ? t(item.title) : t("研究工具")}</span>
      <span className="tool-record-state" title={t(toolStateLabels[item.state])}>
        <Icon name={icon} /><span className="sr-only">{t(toolStateLabels[item.state])}</span>
        {item.elapsedMs !== undefined && <span>{t("{0} 秒", [(item.elapsedMs / 1000).toFixed(2)])}</span>}
      </span>
    </div>
    {excerpt && <p className="tool-excerpt"><small>{t("输出节选")}</small> {excerpt.length > 200 ? excerpt.slice(0, 200).join("") + "…" : line}</p>}
    <details className="tool-record-details">
      <summary><span className="session-chevron"><Icon name="chevron-down" /></span>{t("调用详情")}</summary>
      <dl>
        {item.context && <><dt>{t("输入摘要")}</dt><dd>{toolContext(item, t)}</dd></>}
        <dt>{t("工具")}</dt><dd><code>{item.name}</code></dd>
        <dt>{t("调用标识")}</dt><dd><code>{item.id}</code></dd>
      </dl>
      {(item.state !== "completed" || !item.result) && <p>{t(explanation)}</p>}
      {item.result && <h4>{t("工具返回文本")}</h4>}
      <ToolResult item={item} inline />
    </details>
  </li>;
});

export const ToolHistory = memo(function ToolHistory({ state, activity: items, onEvidence }: Pick<Turn, "state" | "activity"> & { onEvidence?(): void }) {
  const t = useText();
  if (!items?.length) return null;
  const records = <>
      <ol className="tool-records">{items.map(item => <ToolRecord key={item.id} item={item} />)}</ol>
      {onEvidence && <button className="text-action" onClick={onEvidence}>{t("查看本会话研究证据")}</button>}
    </>;
  return state === "running" ? <section className="process tool-history live-tools" aria-label={t("执行记录")}>{records}</section>
    : <details className="process tool-history">
      <summary><span className="session-chevron"><Icon name="chevron-down" /></span><Icon name="list-tree" /><span>{t("执行记录")}</span><small>{activitySummary(items, t)}</small></summary>
      {records}
    </details>;
});
