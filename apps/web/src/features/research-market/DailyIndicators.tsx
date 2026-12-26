import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import type { ResearchTspDaily } from "../../../../../src/types/research-market-card";
import { TSP_DAILY_INDICATOR_FIELDS, type TspDailyIndicatorField } from "../../../../../src/types/tsp-daily-indicators";
import { IconButton } from "../../components/UI";
import { useText } from "../../i18n";
import { fmt, groups, indicators, unitFor, isInitialRsi, type DailyIndicatorGroup, type IndicatorGroup } from "./daily-indicators";
import { useIndicatorFilter } from "./IndicatorFilter";
import { IndicatorNote } from "./IndicatorNote";

type FieldTarget = { group: DailyIndicatorGroup; field: TspDailyIndicatorField; trigger: HTMLButtonElement };
export type DailyIndicatorTarget = DailyIndicatorGroup | FieldTarget;
type OpenDaily = (target: DailyIndicatorTarget) => void;

export function DailyIndicators({ card, selectedGroup, openGroup: open }: {
  card: ResearchTspDaily; selectedGroup?: DailyIndicatorTarget; openGroup?: OpenDaily;
}) {
  const t = useText();
  const { controls, visible } = useIndicatorFilter(TSP_DAILY_INDICATOR_FIELDS);
  const target = typeof selectedGroup === "object" ? selectedGroup : undefined;
  const selected = groups.find(group => group.id === (target?.group ?? selectedGroup));
  if (selected) return <IndicatorCard key={target?.field ?? selected.id} card={card} group={selected} canvas target={target} />;
  return <>
    {open && controls}
    <div className="tsp-daily-cards" role="group" aria-label={t("TSP 日线指标")}>
      {groups.map(group => group.fields.some(field => visible.has(field)) &&
        <IndicatorCard key={group.id} card={card} group={group} open={open} visible={visible} />)}
    </div>
  </>;
}

function IndicatorCard({ card, group, canvas = false, open, visible, target }: {
  card: ResearchTspDaily; group: IndicatorGroup; canvas?: boolean;
  open?: OpenDaily; visible?: ReadonlySet<string>; target?: FieldTarget;
}) {
  const t = useText();
  const id = useId();
  const [expanded, setExpanded] = useState<TspDailyIndicatorField | null>(null);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!target) return;
    setExpanded(target.field);
    content.current?.querySelector<HTMLButtonElement>(`button[aria-controls="${id}-${target.field}"]`)?.focus();
  }, [target, id]);
  useLayoutEffect(() => {
    if (!expanded || !content.current) return;
    const note = document.getElementById(id + "-" + expanded);
    const row = note?.previousElementSibling;
    if (!note || !row) return;
    const bounds = content.current.getBoundingClientRect();
    const overflow = Math.max(0, note.getBoundingClientRect().bottom - bounds.bottom);
    // Keep the focused row visible even when the explanation exceeds the viewport.
    content.current.scrollTop += Math.min(overflow, row.getBoundingClientRect().top - bounds.top);
  }, [expanded, id]);
  const title = t(group.label);
  return <section className="research-market-card tsp-daily-card" data-card="tsp-daily" data-indicator-group={group.id}
    data-pane={canvas ? "canvas" : "session"} aria-labelledby={id}>
    <div className="research-market-header">
      <div><h3 id={id}>{title}</h3><span className="research-market-symbol">{card.symbol}</span></div>
      {open && <IconButton name="panel-right" label={t("在 Canvas 打开{0}", [title])} controls="overview" onClick={() => open(group.id)} />}
    </div>
    <p className="tsp-daily-evidence supporting">
      {card.source} · {t(card.adjustment === "none" ? "未复权" : "前复权")} · <time dateTime={card.date}>{card.date}</time>
    </p>
    <div className="tsp-card-content" ref={content} tabIndex={0} role="region" aria-label={title}>
      <div className="session-observation-rows tsp-daily-table"><table>
          <thead><tr><th scope="col">{t("指标")}</th><th scope="col" className="metric-number">{t("最新值")}</th></tr></thead>
          <tbody>{group.fields.map(field => {
            if (visible && !visible.has(field)) return null;
            const [label, format] = indicators[field];
            const description = id + "-" + field;
            const isExpanded = expanded === field;
            return <Fragment key={field}>
              <tr>
                <th scope="row"><span className="tsp-indicator-label">
                  {open ? <button type="button" className="indicator-jump" aria-label={t("在画布查看{0}的口径", [t(label)])}
                    onClick={event => open({ group: group.id, field, trigger: event.currentTarget })}>{t(label)}</button> : t(label)}
                  {(field.startsWith("rsi_") || field === "atr_14") && <span className="tsp-unit">{t(unitFor(field))}</span>}
                  {isInitialRsi(field, card.values[field], card.barCount) && <span className="tsp-unit">{t("初始值")}</span>}
                  {canvas && <IconButton name="info" label={t("{0} 的说明", [t(label)])} controls={description} expanded={isExpanded}
                    onClick={() => setExpanded(isExpanded ? null : field)} />}</span></th>
                <td data-indicator={field} className="metric-number">{fmt(card.values[field], format)}</td>
              </tr>
              {canvas && <tr id={description} className="tsp-indicator-note" hidden={!isExpanded}><td colSpan={2}>
                <IndicatorNote field={field} value={card.values[field]} volumeUnit={card.volumeUnit} barCount={card.barCount} />
              </td></tr>}
            </Fragment>;
          })}</tbody>
      </table></div>
      {group.id === "volume" && <p className="tsp-daily-evidence supporting">{t("成交量单位")} · {t(unitFor("vol_ma5", card.volumeUnit))}</p>}
      {group.fields.some(field => (!visible || visible.has(field)) && card.values[field] === null) &&
        <p className="tsp-daily-evidence supporting">{t("— 表示窗口或输入不足。")}</p>}
      {canvas && <details className="research-market-data"><summary>{t("归档与公式")}</summary>
        <p className="tsp-daily-evidence supporting">{card.firstDate} → {card.date} · {t("{0} 个交易日", [card.barCount])}</p>
        <p className="tsp-daily-evidence supporting">{t("WhyJ 计算 · 公式 v")}{card.formulaVersion} · <code>{card.formulaRevision}</code></p>
        <p className="tsp-daily-evidence supporting">{t("归档修订")} <code>{card.archiveRevision}</code></p>
        <p className="tsp-daily-evidence supporting">{t("K 线最终状态未知。")}</p>
      </details>}
    </div>
  </section>;
}
