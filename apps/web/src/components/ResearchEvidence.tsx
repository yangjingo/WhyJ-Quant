import type { SessionSnapshot, ToolActivity } from "../client/contract";
import { isResearchMarketCard } from "../../../../src/types/research-market-card";
import { useText } from "../i18n";
import { displayNumber, rowsInRange } from "../features/research-market/PriceChart";
import { EvidenceCounts, turnKey, type ChartViews } from "./Research";
import { toolStateLabels } from "./ToolHistory";
import { ToolResult } from "./ToolResult";

export interface EvidenceTarget {
  workspaceId: string; sessionId: string; turnId: string; activityId: string; date: string;
}

type Call = { item: ToolActivity; turnId: string; at: string };

// Never substitute a different call for the same symbol or a newer tool result.
function chartMatch(snapshot: SessionSnapshot, calls: Call[], target: EvidenceTarget, views?: ChartViews) {
  const { workspaceId, sessionId, turnId, activityId, date } = target;
  if (workspaceId !== snapshot.identity.workspaceId || sessionId !== snapshot.identity.sessionId) return;
  const turns = snapshot.turns.filter(turn => turn.id === turnId);
  if (turns.length !== 1 || turns[0]!.blocks.filter(b => b.type === "genui" && b.toolCallId === activityId).length !== 1) return;
  const matches = calls.filter(call => call.turnId === turnId && call.item.id === activityId);
  const call = matches[0], card = call?.item.marketCard;
  if (matches.length !== 1 || !call || !isResearchMarketCard(card) || card.kind !== "history") return;
  const range = views?.[turnKey(sessionId, turnId)]?.[activityId]?.range ?? "all";
  const rows = rowsInRange(card.rows, range);
  const points = rows.filter(row => row.date === date);
  if (points.length !== 1) return;
  return { call, card, rows, point: points[0]! };
}

export function ResearchEvidence({ snapshot, active, target, views }: {
  snapshot: SessionSnapshot; active: boolean; target?: EvidenceTarget; views?: ChartViews;
}) {
  const t = useText();
  const { output } = snapshot;
  const calls = snapshot.turns.flatMap(turn => (turn.activity ?? []).map(item => ({ item, turnId: turn.id, at: turn.at })));
  const returned = calls.filter(call => !!call.item.result).length;
  const match = target && chartMatch(snapshot, calls, target, views);
  const record = ({ item, turnId, at }: Call, linked = false) =>
    <article className="evidence-card" key={JSON.stringify([turnId, item.id])}>
      <div className="evidence-heading"><h3>{item.title ?? item.name}</h3><span className={"badge " + (item.state === "completed" ? "" : "badge-warning")}>{t(toolStateLabels[item.state])}</span></div>
      <dl className="evidence-facts"><dt>{t("工具")}</dt><dd><code>{item.name}</code></dd><dt>{t("调用标识")}</dt><dd><code>{item.id}</code></dd><dt>{t("所属轮次")}</dt><dd>{at}</dd></dl>
      {item.context && <p>{item.context}</p>}<ToolResult item={item} inline={linked} />
    </article>;
  return <section id={active ? "research-content" : undefined} hidden={!active} className={active ? "research-content" : undefined}
    role="tabpanel" aria-labelledby="research-tab-evidence" tabIndex={0}>
    {target && (match ? <div className="chart-evidence">
      <h3>{t("当前图表")} · {match.card.symbol} · {match.card.source}</h3>
      <div>{match.rows[0]?.date} → {match.rows.at(-1)?.date} · {t("{0} 个交易日", [match.rows.length])}</div>
      <p>{match.point.date} · {t("收盘")} {displayNumber(match.point.close)} · {t("成交量")} {displayNumber(match.point.volume)}</p>
      {record(match.call, true)}
    </div> : <p role="status">{t("未能唯一匹配当前图表的工具记录，请手动核对。")}</p>)}
    <div className="section-intro">
      <h3>{t("判断依据在哪里")}</h3>
      <EvidenceCounts snapshot={snapshot} />
      {calls.length > 0 && <p>{t("请核对来源、数据日期和缺失项。工具成功不代表结论已核验。")}</p>}
    </div>
    {output.evidence.map(item => <article className="evidence-card" key={item.id}>
      <div className="evidence-heading"><h3>{item.label}</h3><span className={"badge " + (item.available ? "" : "badge-warning")}>{item.available ? t("已记录") : t("缺失")}</span></div>
      <dl className="evidence-facts"><dt>{t("来源")}</dt><dd>{item.source?.trim() || t("未提供")}</dd><dt>{t("数据日期")}</dt><dd>{item.asOf?.trim() || t("未提供")}</dd></dl>
      <details><summary>{t("证据标识")}</summary><code>{item.id}</code></details>
    </article>)}
    {!output.evidence.length && !calls.length && <div className="empty-state"><h3>{t("尚无工具返回记录")}</h3><p>{t("当前会话没有工具记录，无法从回答还原原始数据。")}</p></div>}
    {!!calls.length && <section aria-label={t("工具取证记录")}><h3>{t("工具取证记录")}</h3><p>{t("工具返回记录 {0} / {1}，包含失败时保存的内容。返回时间与行情日期可能不同。", [returned, calls.length])}</p>
      {calls.filter(call => call !== match?.call).map(call => record(call))}
    </section>}
    <p className="notice">{t("来源摘要与工具返回均不代表独立核验。此入口不读取本地原始文件，也不提供完整归档或报告。")}</p>
  </section>;
}
