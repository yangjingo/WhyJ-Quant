import { useLayoutEffect, useRef } from "react";
import type { ArtifactSummary, SavedResearch, Turn, WorkspaceIdentity } from "../client/contract";
import { isResearchMarketCard } from "../../../../src/types/research-market-card";
import { useText } from "../i18n";
import { TurnRows, type ChartViews } from "./Research";
import "../styles/fixed-record.css";

export function sameVersion(a: ArtifactSummary, b: ArtifactSummary) {
  return a.id === b.id && a.version === b.version && a.sha256 === b.sha256;
}

export function matchesRecord(record: SavedResearch, requested: ArtifactSummary, owner: WorkspaceIdentity) {
  return record.identity.workspaceId === owner.workspaceId && record.identity.sessionId === owner.sessionId
    && (!requested.runId || requested.runId === record.identity.runId) && sameVersion(record.artifact, requested);
}

/** A single summary must never imply that separate observations describe one day or symbol. */
function dailyObservation(turns: readonly Turn[]) {
  const cards = turns.flatMap(turn => turn.blocks.flatMap(block => {
    if (block.type !== "genui" || turn.role !== "assistant") return [];
    const matches = turn.activity?.filter(item => item.id === block.toolCallId);
    const item = matches?.length === 1 ? matches[0] : undefined;
    const card = item?.marketCard;
    return item?.state === "completed" && card?.kind === "tsp-daily" && isResearchMarketCard(card) ? [card] : [];
  }));
  return cards.length === 1 ? cards[0] : undefined;
}

const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });

export function FixedRecord({ saved, views, onCopy, onBack, onPreview }: {
  saved: SavedResearch; views?: ChartViews; onCopy(status: string): void; onBack(): void; onPreview?(): void;
}) {
  const t = useText();
  const heading = useRef<HTMLHeadingElement>(null);
  const { artifact, turns, identity, evidence } = saved;
  let start = Math.max(0, turns.length - 1);
  while (start > 0 && turns[start]?.role !== "user") start--;
  const latest = turns.slice(start);
  const observation = dailyObservation(latest);
  useLayoutEffect(() => {
    const panel = heading.current?.closest(".research-content");
    if (panel) panel.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [saved]);
  return <section className="saved-report fixed-record" aria-label={t("保存的研究记录")}>
    <header className="fixed-record-header">
      <div>
        <h3 ref={heading} tabIndex={-1}>{t("固定记录 · v")}{artifact.version} · {artifact.sha256.slice(0, 8)}</h3>
        {observation && <span>{observation.symbol} · {t("数据日期")} {observation.date}</span>}
      </div>
      <button className="action" onClick={onBack}>{t("返回版本列表")}</button>
    </header>
    <p className="supporting">{artifact.title} · {t("保存时间")} {artifact.createdAt}</p>
    {observation && <div className="fixed-record-value">
      <span>{t("最后一轮")} · RSI 14 ({t("无量纲")})</span>
      <strong>{observation.values.rsi_14 === null ? t("输入不足") : decimal.format(observation.values.rsi_14)}</strong>
      <span>{observation.source} · {t(observation.adjustment === "none" ? "未复权" : "前复权")} · {t("{0} 个交易日", [observation.barCount])}</span>
      {observation.barCount === 1 && observation.values.rsi_14 === 0 && <span>{t("归档首条 RSI 为初始值。")}</span>}
    </div>}
    {!turns.length && <p className="notice">{t("此版本没有对话记录。")}</p>}
    {onPreview && <button className="text-action" onClick={onPreview}>{t("打开交互报告")}</button>}
    <p className="supporting">{t("只读记录，未恢复或启动运行。证据 ")}{evidence.filter(item => item.available).length} / {evidence.length}{t(" 可用，数据仍需核对。")}</p>
    {start > 0 && <details><summary>{t("查看本版更早的轮次")}</summary>
      <TurnRows snapshot={{ identity, turns: turns.slice(0, start) }} views={views} onCopy={onCopy} />
    </details>}
    <TurnRows snapshot={{ identity, turns: latest }} views={views} onCopy={onCopy} />
  </section>;
}
