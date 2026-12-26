import { createContext, memo, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Spec } from "@json-render/core";
import { JSONUIProvider, Renderer, type ComponentRegistry, type ComponentRenderProps } from "@json-render/react";
import type { MarketQuote, ToolActivity } from "../../client/contract";
import { Icon, IconButton } from "../../components/UI";
import { useText } from "../../i18n";
import { isResearchMarketCard, researchNewsUrl, type ResearchBar, type ResearchMarketCard } from "../../../../../src/types/research-market-card";
import { DailyIndicators, type DailyIndicatorTarget } from "./DailyIndicators";
import { displayNumber, PriceChart, rowsInRange } from "./PriceChart";

const plotModes = [["line", "折线"], ["candle", "K 线"]] as const;
type PlotMode = typeof plotModes[number][0];
type PriceDisplay = "table" | PlotMode;
export interface ChartView { range: "20" | "60" | "all"; mode: PlotMode }
const defaultChartView: ChartView = { range: "all", mode: "line" };

const labels = { quote: "行情摘要", history: "历史行情", news: "标的新闻", unavailable: "行情资料", "tsp-daily": "TSP 日线指标" };
const adjustments = new Map([["forward-adjusted", "前复权"], ["unadjusted", "未复权"], ["unit-nav", "单位净值"], ["index-level", "指数点位"]]);
const originLabels = new Map([["provider", "来源返回"], ["cache", "缓存"], ["stale-cache", "旧缓存"]]);
const headlineTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" });

type Observation = Pick<ResearchBar, "date" | "close" | "volume"> & {
  id: string; capturedAt: number; symbol: string; source: string; basis: string;
};
type CardContext = {
  onCheck?(date: string): void;
  observations?: readonly Observation[];
  card?: ResearchMarketCard; chart: ChartView; changeChart(view: ChartView): void;
  groups?: Record<string, MarketQuote[]>;
  dailyGroup?: DailyIndicatorTarget; openDailyGroup?(group: DailyIndicatorTarget): void;
};
const defaults: CardContext = { chart: defaultChartView, changeChart() {} };
const Context = createContext(defaults);

function SourceCaption({ card }: { card: Extract<ResearchMarketCard, { rows: unknown }> }) {
  const t = useText();
  const origin = originLabels.get(card.origin);
  return <p className="research-market-source">{t("日线")} · {card.source} · {t(adjustments.get(card.adjustment) ?? "复权口径未知")}
    {origin ? ` · ${t(origin)}` : ""}</p>;
}

function PriceSummary() {
  const t = useText();
  const { card } = useContext(Context);
  if (card?.kind !== "quote") return null;
  const row = card.rows.at(-1);
  if (!row) return null;
  return <><div className="research-market-quote"><strong>{displayNumber(row.close)}</strong><time dateTime={row.date}>{row.date}</time></div>
    <dl className="research-market-metrics">{([["开盘", row.open], ["最高", row.high], ["最低", row.low], ["成交量", row.volume]] as const)
      .map(([name, value]) => <div key={name}><dt>{t(name)}</dt><dd>{displayNumber(value)}</dd></div>)}</dl>
    <SourceCaption card={card} /></>;
}

const PriceTable = memo(function PriceTable({ rows }: { rows: readonly ResearchBar[] }) {
  const t = useText();
  return <div className="research-price-table" tabIndex={0} role="region" aria-label={t("逐日行情表")}>
    <table><thead><tr>{["交易日", "开盘", "最高", "最低", "收盘", "成交量"].map(title => <th key={title} scope="col">{t(title)}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.date}><th scope="row"><time dateTime={row.date}>{row.date}</time></th>
        {[row.open, row.high, row.low, row.close, row.volume].map((number, index) => <td key={index}>{displayNumber(number)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
});

function PricePlots({ rows, mode, onSelectDate }: { rows: ResearchBar[]; mode: PlotMode; onSelectDate?(date: string): void }) {
  const t = useText();
  return <>
    <PriceChart rows={rows} candle={mode === "candle"} volume={false} onSelectDate={onSelectDate} />
    {rows.some(row => row.volume !== null) && <><p className="research-market-source">{t("成交量 · 来源原始单位")}</p><PriceChart rows={rows} candle={false} volume onSelectDate={onSelectDate} /></>}
  </>;
}

function PriceHistory() {
  const t = useText();
  const { card, chart, changeChart, onCheck } = useContext(Context);
  const [day, setDay] = useState<string>();
  const rows = useMemo(() => card?.kind === "history" && rowsInRange(card.rows, chart.range), [card, chart.range]);
  if (card?.kind !== "history" || !rows) return null;
  const point = onCheck && (rows.find(row => row.date === day) ?? rows.at(-1));
  return <><div className="research-market-controls">
    <div role="group" aria-label={t("行情区间")}>{([["20", "20 日"], ["60", "60 日"], ["all", "全部"]] as const)
      .filter(([value]) => value === "all" || Number(value) < card.rows.length)
      .map(([value, title]) => <button key={value} type="button" aria-pressed={chart.range === value} onClick={() => changeChart({ ...chart, range: value })}>{t(title)}</button>)}</div>
    <div role="group" aria-label={t("图表类型")}>{plotModes.map(([value, title]) =>
      <button key={value} type="button" aria-pressed={chart.mode === value} onClick={() => changeChart({ ...chart, mode: value })}>{t(title)}</button>)}</div>
  </div>
    <p className="research-market-range">{rows[0]?.date} → {rows.at(-1)?.date} <span>{t("{0} 个交易日", [rows.length])}</span></p>
    <PricePlots rows={rows} mode={chart.mode} onSelectDate={onCheck ? setDay : undefined} />
    {point && <div className="chart-check">
      <span aria-live="polite">{point.date} · {t("收盘")} {displayNumber(point.close)} · {t("成交量")} {displayNumber(point.volume)}</span>
      <button className="text-action" onClick={() => onCheck(point.date)}>{t("核对这张图")} ↗</button>
    </div>}
    <SourceCaption card={card} />
    <details className="research-market-data"><summary>{t("查看逐日数据")}</summary><PriceTable rows={rows} /></details>
  </>;
}

function Headlines() {
  const t = useText();
  const { card } = useContext(Context);
  if (card?.kind !== "news") return null;
  const states = { empty: "这个区间暂无标的新闻。", "outside-window": "来源未覆盖请求区间。", unavailable: "新闻来源暂不可用。" };
  if (card.status !== "available") return <p role="status" className="supporting">{t(states[card.status])}</p>;
  return <ul className="research-market-news">{card.articles.map((article, index) => <li key={index}>
    {researchNewsUrl(article.url) ? <a href={article.url} target="_blank" rel="noopener noreferrer">{article.title}</a> : <span>{article.title}</span>}
    <small>{article.publisher} · <time dateTime={article.publishedAt}>{headlineTime.format(new Date(article.publishedAt))} UTC</time></small>
  </li>)}</ul>;
}

function QuoteGroup({ element }: ComponentRenderProps<{ title: string; dataRef: "watchlist" | "market" }>) {
  const { title, dataRef: group } = element.props;
  const t = useText();
  const { groups } = useContext(Context);
  const rows = groups?.[group] ?? [];
  const detailsId = useId();
  const freshness = { available: "", "outside-window": "最近可用，超出请求窗口", unavailable: "无数据", refreshing: "刷新中 · 旧值", stale: "刷新失败 · 旧值" };
  const body = <section className="quote-group">
    {group === "market" && <h3><span className="quote-group-title"><Icon name="chart-line" />{title}</span><small>{rows.length}</small></h3>}
    {rows.map((q, index) => {
      const description = `${detailsId}-${index}`;
      return <div className="quote-item" key={q.code} data-quote-tooltip>
        <div className="quote-row" tabIndex={0} aria-describedby={description}
          onClick={event => event.currentTarget.focus({ preventScroll: true })}>
          <small>{q.code}</small><span>{q.name}</span><strong className={q.change === null ? "" : q.change > 0 ? "up" : q.change < 0 ? "down" : ""}>{q.change === null ? "—" : (q.change > 0 ? "+" : "") + q.change.toFixed(2) + "%"}</strong>
        </div>
        <p className="quote-meta" id={description} role="tooltip">{t(q.basis === "snapshot" ? "指数快照" : "历史日线")} {q.value === null ? "—" : q.value.toFixed(2)} · {t(q.basis === "snapshot" ? "相对前收涨跌" : "相邻日线涨跌，非当日快照")}<br />{t("数据日期 ")}{q.asOfDate ?? t("未提供")}{q.asOfTime ? " " + q.asOfTime : ""} · {q.provider ?? t("暂无来源")}{q.freshness && freshness[q.freshness] ? " · " + t(freshness[q.freshness]) : ""}</p>
      </div>;
    })}
  </section>;
  return group === "watchlist" ? <details open><summary className="watch-heading">
    <span className="quote-group-title"><Icon name="bookmark" />{title}</span><small>{rows.length}</small><Icon name="chevron-down" />
  </summary>{rows.length ? body : <p className="overview-empty">{t("从会话菜单加入自选后，标的将在这里显示。")}</p>}</details> : body;
}

// Only local specs choose a registered component. Validated Host data stays in context.
const registry = {
  Stack: ({ children }) => <>{children}</>,
  QuoteGroup, PriceSummary, PriceHistory, Headlines,
  TspDailyIndicators: function TspDailyIndicators() {
    const { card, dailyGroup, openDailyGroup } = useContext(Context);
    return card?.kind === "tsp-daily" ? <DailyIndicators key={card.archiveRevision} card={card} selectedGroup={dailyGroup} openGroup={openDailyGroup} /> : null;
  },
  Notice: function Notice() {
    const t = useText();
    return <p role="status" className="supporting">{t("当前数据不可用，可查看工具执行详情。")}</p>;
  },
  ObservationTable: function ObservationTable() {
    const { observations: rows = [] } = useContext(Context);
    const t = useText();
    return <section className="research-market-card session-observations" aria-label={t("逐日观察")}>
      <h3>{t("逐日观察")} <small>{t("{0} 条", [rows.length])}</small></h3>
      <details className="research-market-data">
        <summary><Icon name="chevron-down" />{t("采集规则")}</summary>
        <ul>
          <li>{t("通过工作区 Source 读取日线。交易日以数据源返回为准。")}</li>
          <li>{t("按标的、交易日、来源和价格口径对齐。同一条观察以最近返回的数据更新。")}</li>
          <li>{t("保留实际零值。缺失成交量显示为「未提供」，沿用来源原始单位。")}</li>
        </ul>
      </details>
      <div className="session-observation-rows" tabIndex={0} role="region" aria-label={t("逐日观察表")}>
        <table><thead><tr>{["交易日", "标的", "收盘", "成交量", "来源与口径"].map(title => <th key={title} scope="col">{t(title)}</th>)}</tr></thead>
          <tbody>{rows.map(row => <tr key={row.id} data-observation-id={row.id}>
            <th scope="row"><time dateTime={row.date}>{row.date}</time></th>
            <td>{row.symbol}</td><td>{displayNumber(row.close)}</td><td>{row.volume === null ? t("未提供") : displayNumber(row.volume)}</td>
            <td>{row.source} · {t(adjustments.get(row.basis) ?? "口径未知")}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>;
  },
} satisfies ComponentRegistry;

function RenderSpec({ spec, ...context }: { spec: Spec } & Partial<CardContext>) {
  return <JSONUIProvider registry={registry}>
    <Context.Provider value={{ ...defaults, ...context }}><Renderer spec={spec} registry={registry} /></Context.Provider>
  </JSONUIProvider>;
}

function toolSpec(type: Exclude<keyof typeof registry, "Stack" | "QuoteGroup">): Spec {
  return { root: "content", elements: { content: { type, props: {} } } };
}
const cardSpecs = {
  quote: toolSpec("PriceSummary"), history: toolSpec("PriceHistory"), news: toolSpec("Headlines"),
  unavailable: toolSpec("Notice"), "tsp-daily": toolSpec("TspDailyIndicators"),
};
const observationSpec = toolSpec("ObservationTable");

export function observationRows(activity: readonly ToolActivity[]) {
  const rows = new Map<string, Observation>();
  for (const { state, marketCard: card, result } of activity) {
    if (state !== "completed" || card?.kind !== "history" || !isResearchMarketCard(card)) continue;
    const capturedAt = result ? Date.parse(result.capturedAt) : -Infinity;
    if (Number.isNaN(capturedAt)) continue;
    for (const { date, close, volume } of card.rows) {
      const id = JSON.stringify([card.symbol, date, card.source, card.adjustment]);
      if ((rows.get(id)?.capturedAt ?? -Infinity) > capturedAt) continue;
      rows.set(id, { id, capturedAt, symbol: card.symbol, date, source: card.source, basis: card.adjustment, close, volume });
    }
  }
  return [...rows.values()];
}

export const ResearchObservations = memo(function ResearchObservations(props: { activity: readonly ToolActivity[] } | { rows: Observation[] }) {
  const rows = "rows" in props ? props.rows : observationRows(props.activity);
  return rows.length ? <RenderSpec spec={observationSpec} observations={rows} /> : null;
});

export function ResearchCard({ card, view = defaultChartView, changeView, actions, onCheck, pane = "session", dailyGroup, openDailyGroup }: {
  onCheck?(date: string): void;
  card: ResearchMarketCard; view?: ChartView; changeView(view: ChartView): void; actions?: ReactNode; pane?: "session" | "canvas";
  dailyGroup?: DailyIndicatorTarget; openDailyGroup?(group: DailyIndicatorTarget): void;
}) {
  const t = useText();
  const title = t(labels[card.kind === "unavailable" ? card.label : card.kind]);
  const content = <RenderSpec spec={cardSpecs[card.kind]} card={card} chart={view} changeChart={changeView} onCheck={onCheck}
    dailyGroup={dailyGroup} openDailyGroup={openDailyGroup} />;
  if (card.kind === "tsp-daily") return content;
  return <section className="research-market-card" data-pane={pane} aria-label={title} data-card={card.kind}>
    <div className="research-market-header">
      <div><h3>{title}</h3>{"symbol" in card && <span className="research-market-symbol">{card.symbol}</span>}</div>
      {actions}
    </div>
    {content}
  </section>;
}

export function ExpandedPriceView({ card, view = defaultChartView, onClose }: {
  card: Extract<ResearchMarketCard, { rows: unknown }>; view?: ChartView; onClose(): void;
}) {
  const t = useText();
  const [display, setDisplay] = useState<PriceDisplay>(card.kind === "history" ? view.mode : "table");
  const rows = useMemo(() => rowsInRange(card.rows, view.range), [card.rows, view.range]);
  const header = useRef<HTMLElement>(null);
  useLayoutEffect(() => { header.current?.querySelector("button")?.focus({ preventScroll: true }); }, []);
  return <section className="research-expanded-view" aria-labelledby="expanded-price-title" onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); onClose(); }
  }}>
    <header className="modal-header" ref={header}>
      <h2 id="expanded-price-title">{t("行情详情")} · {card.symbol}</h2>
      <IconButton className="research-expand-action" name="minimize-2" label={t("收起行情")} onClick={onClose} />
    </header>
    <div className="research-table-meta"><SourceCaption card={card} /><small>{t("{0} 个交易日", [rows.length])}</small></div>
    {card.kind === "history" && <div className="research-market-controls research-expanded-controls">
      <div role="group" aria-label={t("行情显示方式")}>
        {([["table", "表格"], ...plotModes] as const).map(([value, label]) =>
          <button key={value} type="button" aria-pressed={display === value} onClick={() => setDisplay(value)}>{t(label)}</button>)}
      </div>
    </div>}
    {display === "table" ? <PriceTable rows={rows} />
      : <div className="research-expanded-plots"><PricePlots rows={rows} mode={display} /></div>}
  </section>;
}

export function MarketOverviewCards({ rows, portfolio }: { rows: readonly MarketQuote[]; portfolio: string }) {
  const t = useText();
  const watchlist = rows.filter(row => row.group === "watchlist"), market = rows.filter(row => row.group !== "watchlist");
  const spec: Spec = { root: "groups", elements: {
    groups: { type: "Stack", props: {}, children: watchlist.length || portfolio ? ["watchlist", "market"] : ["market"] },
    watchlist: { type: "QuoteGroup", props: { dataRef: "watchlist", title: portfolio || t("观察组") }, children: [] },
    market: { type: "QuoteGroup", props: { dataRef: "market", title: t("指数") }, children: [] },
  } };
  return <RenderSpec spec={spec} groups={{ watchlist, market }} />;
}
