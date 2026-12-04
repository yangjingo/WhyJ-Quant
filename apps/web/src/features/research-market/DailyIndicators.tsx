import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import type { ResearchTspDaily } from "../../../../../src/types/research-market-card";
import type { TspDailyIndicatorField } from "../../../../../src/types/tsp-daily-indicators";
import { IconButton } from "../../components/UI";
import { useText } from "../../i18n";

type Format = "price" | "percent" | "index" | "volume" | "multiple";
type Indicator = readonly [label: string, format: Format, explanation: string, period?: number];

const groups = [
  { id: "price", label: "价格变化", fields: ["prev_close", "change_pct", "change_amount", "amplitude"] },
  { id: "averages", label: "均线", fields: ["ma5", "ma10", "ma20", "ma30", "ma60", "ema5", "ema10", "ema20", "ema30", "ema60"] },
  { id: "oscillators", label: "振荡指标", fields: ["macd_dif", "macd_dea", "macd_hist", "kdj_k", "kdj_d", "kdj_j", "rsi_6", "rsi_14", "rsi_24"] },
  { id: "volatility", label: "区间与波动", fields: ["boll_upper", "boll_lower", "atr_14", "high_60d", "low_60d", "annual_vol_20d"] },
  { id: "volume", label: "成交量", fields: ["vol_ma5", "vol_ma10", "vol_ratio_5d"] },
  { id: "momentum", label: "动量", fields: ["momentum_5d", "momentum_10d", "momentum_20d", "momentum_30d", "momentum_60d"] },
] as const satisfies ReadonlyArray<{ id: string; label: string; fields: readonly TspDailyIndicatorField[] }>;
type IndicatorGroup = typeof groups[number];
export type DailyIndicatorGroup = IndicatorGroup["id"];

const ma = "最近 {0} 条收盘价的简单平均，含当前收盘。需要 {0} 条日线。";
const ema = "收盘价的指数移动平均，新值权重为 2 ÷ ({0} + 1)，以归档首条收盘价为初值。";
const momentum = "当前收盘价 ÷ {0} 条日线之前的收盘价 − 1。需要 {0} 条日线之前的收盘价。";
const rsi = "分别对上涨和下跌的幅度做指数平滑，权重为 1 ÷ {0}，再计算 100 − 100 ÷ (1 + 平均涨幅 ÷ 平均跌幅)。归档首条为 0。";
const volumeMean = "最近 {0} 条成交量的简单平均，含当前成交量。需要 {0} 条日线。";
const kdjWindow = "KDJ 使用 9 条日线。区间无高低差时无值。";
const indicators: Record<TspDailyIndicatorField, Indicator> = {
  prev_close: ["前收盘", "price", "同一归档、同一复权口径下的上一条收盘价。归档首条无值。"],
  change_pct: ["涨跌幅", "percent", "当前收盘价 ÷ 上一条收盘价 − 1。归档首条无值。"],
  change_amount: ["涨跌额", "price", "当前收盘价减上一条收盘价。归档首条无值。"],
  amplitude: ["振幅", "percent", "当日最高价减最低价，再除以上一条收盘价。归档首条无值。"],
  ma5: ["MA 5", "price", ma, 5], ma10: ["MA 10", "price", ma, 10], ma20: ["MA 20", "price", ma, 20],
  ma30: ["MA 30", "price", ma, 30], ma60: ["MA 60", "price", ma, 60],
  ema5: ["EMA 5", "price", ema, 5], ema10: ["EMA 10", "price", ema, 10], ema20: ["EMA 20", "price", ema, 20],
  ema30: ["EMA 30", "price", ema, 30], ema60: ["EMA 60", "price", ema, 60],
  macd_dif: ["MACD DIF", "price", "收盘价的 EMA 12 减 EMA 26。正值表示短周期均线高于长周期均线。"],
  macd_dea: ["MACD DEA", "price", "DIF 的 EMA 9，用于观察均线差的变化趋势。"],
  macd_hist: ["MACD 柱值", "price", "2 × (DIF − DEA)。正值表示 DIF 高于 DEA。"],
  boll_upper: ["布林上轨", "price", "MA 20 加最近 20 条收盘价样本标准差的两倍。需要 20 条日线。"],
  boll_lower: ["布林下轨", "price", "MA 20 减最近 20 条收盘价样本标准差的两倍。需要 20 条日线。"],
  kdj_k: ["KDJ K", "index", "用 (收盘价 − 区间最低价) ÷ (区间最高价 − 区间最低价) × 100 表示收盘的位置，再以 1/3 权重平滑得到 K。"],
  kdj_d: ["KDJ D", "index", "对 K 值再做一轮指数平滑，新值权重为 1/3。"],
  kdj_j: ["KDJ J", "index", "3 × K − 2 × D。放大 K 与 D 的差值，允许超出 0–100。"],
  atr_14: ["ATR 14", "price", "真实波幅取最高价与最低价之差、最高价与前收价之差的绝对值、最低价与前收价之差的绝对值三者的最大值。以 1/14 权重平滑，首条取高低价差。"],
  vol_ma5: ["5 日均量", "volume", volumeMean, 5], vol_ma10: ["10 日均量", "volume", volumeMean, 10],
  vol_ratio_5d: ["5 日量比", "multiple", "当前成交量 ÷ 此前 5 条日线的平均成交量。1 倍表示持平。历史不足或均量为 0 时无值。"],
  high_60d: ["60 日最高收盘", "price", "最近 60 条收盘价中的最大值，含当前收盘。需要 60 条日线。"],
  low_60d: ["60 日最低收盘", "price", "最近 60 条收盘价中的最小值，含当前收盘。需要 60 条日线。"],
  momentum_5d: ["5 日动量", "percent", momentum, 5], momentum_10d: ["10 日动量", "percent", momentum, 10],
  momentum_20d: ["20 日动量", "percent", momentum, 20], momentum_30d: ["30 日动量", "percent", momentum, 30],
  momentum_60d: ["60 日动量", "percent", momentum, 60],
  annual_vol_20d: ["20 日年化波动率", "percent", "最近 20 个相邻收盘收益率的样本标准差乘 √252。需要 21 条日线。"],
  rsi_6: ["RSI 6", "index", rsi, 6], rsi_14: ["RSI 14", "index", rsi, 14], rsi_24: ["RSI 24", "index", rsi, 24],
};

const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 4 });
const fmt = (value: number | null, format: Format) => value === null ? "—"
  : format === "percent" ? percent.format(value)
  : decimal.format(value) + (format === "multiple" ? "×" : "");

const averagePeriods = [5, 10, 20, 30, 60] as const;
const oscillatorRows = [
  { title: "MACD", fields: ["macd_dif", "macd_dea", "macd_hist"], labels: ["DIF", "DEA", "柱值"] },
  { title: "KDJ", fields: ["kdj_k", "kdj_d", "kdj_j"], labels: ["K", "D", "J"] },
  { title: "RSI", fields: ["rsi_6", "rsi_14", "rsi_24"], labels: ["6", "14", "24"] },
] as const;

function IndicatorValues({ card, fields, labels }: {
  card: ResearchTspDaily; fields: readonly TspDailyIndicatorField[]; labels?: readonly string[];
}) {
  const t = useText();
  return <dl className="tsp-summary-values">{fields.map((field, index) => {
    const [label, format] = indicators[field];
    return <div key={field}>
      <dt>{t(labels?.[index] ?? label)}</dt>
      <dd data-indicator={field}>{fmt(card.values[field], format)}</dd>
    </div>;
  })}</dl>;
}

function IndicatorSummary({ card, group }: { card: ResearchTspDaily; group: IndicatorGroup }) {
  const t = useText();
  switch (group.id) {
    case "price":
      return <div className="tsp-price-summary"><IndicatorValues card={card} fields={group.fields} /></div>;
    case "averages":
      return <table className="tsp-average-summary">
        <thead><tr><th scope="col">{t("周期（日）")}</th><th scope="col">MA</th><th scope="col">EMA</th></tr></thead>
        <tbody>{averagePeriods.map(period => <tr key={period}>
          <th scope="row">{period}</th>
          <td data-indicator={`ma${period}`}>{fmt(card.values[`ma${period}`], "price")}</td>
          <td data-indicator={`ema${period}`}>{fmt(card.values[`ema${period}`], "price")}</td>
        </tr>)}</tbody>
      </table>;
    case "oscillators":
      return <div className="tsp-oscillator-summary">
        {oscillatorRows.map(({ title, fields, labels }) => <div className="tsp-oscillator-row" key={title}>
          <strong>{title}</strong><IndicatorValues card={card} fields={fields} labels={labels} />
        </div>)}
      </div>;
    case "volatility":
      return <div className="tsp-range-summary"><IndicatorValues card={card}
        fields={["boll_lower", "boll_upper", "low_60d", "high_60d", "atr_14", "annual_vol_20d"]} /></div>;
    case "volume":
      return <div className="tsp-volume-summary">
        <IndicatorValues card={card} fields={["vol_ratio_5d"]} />
        <IndicatorValues card={card} fields={["vol_ma5", "vol_ma10"]} />
        <p className="supporting">{t("成交量单位")} · {t({ share: "股", hand: "手", unknown: "来源单位未知" }[card.volumeUnit])}</p>
      </div>;
    case "momentum": {
      const scale = Math.max(...group.fields.map(field => Math.abs(card.values[field] ?? 0)));
      return <>
        <dl className="tsp-momentum-summary">{group.fields.map(field => {
          const value = card.values[field];
          const width = scale > 0 && value !== null ? Math.abs(value) / scale * 50 : 0;
          return <div key={field}>
            <dt>{t(indicators[field][0])}</dt>
            <dd>
              <span className="tsp-momentum-track" aria-hidden="true">
                <span className="tsp-momentum-bar" style={{ width: width + "%", left: (value !== null && value < 0 ? 50 - width : 50) + "%" }} />
              </span>
              <span data-indicator={field}>{fmt(value, "percent")}</span>
            </dd>
          </div>;
        })}</dl>
        {scale > 0 && <p className="tsp-momentum-scale">{t("对称量程 ±{0}", [percent.format(scale)])}</p>}
      </>;
    }
  }
}

export function DailyIndicators({ card, selectedGroup, openGroup }: {
  card: ResearchTspDaily;
  selectedGroup?: DailyIndicatorGroup;
  openGroup?(group: DailyIndicatorGroup): void;
}) {
  const t = useText();
  const selected = groups.find(group => group.id === selectedGroup);
  if (selected) return <IndicatorCard key={selected.id} card={card} group={selected} canvas />;
  return <div className="tsp-daily-cards" role="group" aria-label={t("TSP 日线指标")}>
    {groups.map(group => <IndicatorCard key={group.id} card={card} group={group}
      open={openGroup && (() => openGroup(group.id))} />)}
  </div>;
}

function IndicatorCard({ card, group, canvas = false, open }: {
  card: ResearchTspDaily; group: IndicatorGroup; canvas?: boolean; open?(): void;
}) {
  const t = useText();
  const id = useId();
  const [expanded, setExpanded] = useState<TspDailyIndicatorField | null>(null);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!expanded || !content.current) return;
    const note = document.getElementById(id + "-" + expanded);
    if (!note) return;
    const overflow = note.getBoundingClientRect().bottom - content.current.getBoundingClientRect().bottom;
    if (overflow > 0) content.current.scrollTop += overflow;
  }, [expanded, id]);
  const volumeUnit = { share: "股", hand: "手", unknown: "来源单位未知" }[card.volumeUnit];
  const units = { price: "价格单位", percent: "%", index: "无量纲", volume: volumeUnit, multiple: "倍" };
  const title = t(group.label);
  return <section className="research-market-card tsp-daily-card" data-card="tsp-daily" data-indicator-group={group.id}
    data-pane={canvas ? "canvas" : "session"} aria-labelledby={id}>
    <div className="research-market-header">
      <div><h3 id={id}>{title}</h3><span className="research-market-symbol">{card.symbol}</span></div>
      {open && <IconButton name="panel-right" label={t("在 Canvas 打开{0}", [title])} controls="overview" onClick={open} />}
    </div>
    <p className="tsp-daily-evidence supporting">
      {card.source} · {t(card.adjustment === "none" ? "未复权" : "前复权")} · <time dateTime={card.date}>{card.date}</time>
    </p>
    <div className="tsp-card-content" ref={content} tabIndex={0} role="region" aria-label={title}>
      {canvas ? <div className="session-observation-rows tsp-daily-table">
        <table>
          <thead><tr><th scope="col">{t("指标")}</th><th scope="col" className="metric-number">{t("最新值")}</th></tr></thead>
          <tbody>{group.fields.map(field => {
            const [label, format, explanation, period] = indicators[field];
            const description = id + "-" + field;
            const isExpanded = expanded === field;
            return <Fragment key={field}>
              <tr>
                <th scope="row"><span className="tsp-indicator-label">{t(label)}
                  <IconButton name="info" label={t("{0} 的说明", [t(label)])} controls={description} expanded={isExpanded}
                    onClick={() => setExpanded(isExpanded ? null : field)} /></span></th>
                <td data-indicator={field} className="metric-number">{fmt(card.values[field], format)}</td>
              </tr>
              <tr id={description} className="tsp-indicator-note" hidden={!isExpanded}><td colSpan={2}>
                <p>{t(explanation, period === undefined ? undefined : [period])} {field.startsWith("kdj_") && t(kdjWindow)}</p>
                <small>{t("单位")} · {t(units[format])}</small>
              </td></tr>
            </Fragment>;
          })}</tbody>
        </table>
      </div> : <IndicatorSummary card={card} group={group} />}
      {group.fields.some(field => card.values[field] === null) &&
        <p className="tsp-daily-evidence supporting">{t("— 表示窗口或输入不足。")}</p>}
      {canvas && <details className="research-market-data"><summary>{t("归档与公式")}</summary>
        <p className="tsp-daily-evidence supporting">{card.firstDate} → {card.date} · {t("{0} 个交易日", [card.barCount])}</p>
        <p className="tsp-daily-evidence supporting">{t("公式版本")} {card.formulaVersion} · <code>{card.formulaRevision}</code></p>
        <p className="tsp-daily-evidence supporting">{t("归档修订")} <code>{card.archiveRevision}</code></p>
        <p className="tsp-daily-evidence supporting">{t("K 线最终状态未知。")}</p>
      </details>}
    </div>
  </section>;
}
