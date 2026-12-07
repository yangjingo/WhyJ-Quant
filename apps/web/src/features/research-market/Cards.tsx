import { createContext, lazy, Suspense, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defineCatalog, type Spec } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { schema } from "@json-render/react/schema";
import { z } from "zod";
import type { MarketQuote, ToolActivity } from "../../client/contract";
import { Icon, IconButton } from "../../components/UI";
import { useText } from "../../i18n";
import { isResearchMarketCard, researchNewsUrl, type ResearchBar, type ResearchMarketCard } from "../../../../../src/types/research-market-card";
import { DailyIndicators, type DailyIndicatorGroup } from "./DailyIndicators";

const PriceChart = lazy(() => import("./PriceChart").then(module => ({ default: module.PriceChart })));
const plotModes = [["line", "折线"], ["candle", "K 线"]] as const;
type PlotMode = typeof plotModes[number][0];
type PriceDisplay = "table" | PlotMode;
export interface ChartView { range: "20" | "60" | "all"; mode: PlotMode }
const defaultChartView: ChartView = { range: "all", mode: "line" };
const rowsInRange = (rows: ResearchBar[], range: ChartView["range"]) => range === "all" ? rows : rows.slice(-Number(range));

const labels = { quote: "行情摘要", history: "历史行情", news: "标的新闻", unavailable: "行情资料", "tsp-daily": "TSP 日线指标" };
const adjustments = new Map([["forward-adjusted", "前复权"], ["unadjusted", "未复权"], ["unit-nav", "单位净值"], ["index-level", "指数点位"]]);
const originLabels = new Map([["provider", "来源返回"], ["cache", "缓存"], ["stale-cache", "旧缓存"]]);
const displayNumber = (value: number | null) => value === null ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 6 });
const headlineTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" });

type CardContext = {
  card?: ResearchMarketCard; tool?: ToolActivity; chart: ChartView; changeChart(view: ChartView): void;
  groups?: Record<string, MarketQuote[]>;
  dailyGroup?: DailyIndicatorGroup; openDailyGroup?(group: DailyIndicatorGroup): void;
};
const Context = createContext<CardContext>({ chart: defaultChartView, changeChart() {} });
const dataRef = z.object({ dataRef: z.literal("tool-result") });
const observationFields = z.object({
  id: z.string(), symbol: z.string(), date: z.string(), source: z.string(), basis: z.string(),
  close: z.number(), volume: z.number().nullable(),
});

const catalog = defineCatalog(schema, {
  components: {
    Stack: { props: z.object({}), description: "Stacked Canvas groups" },
    QuoteGroup: { props: z.object({ title: z.string(), dataRef: z.enum(["watchlist", "market"]) }), description: "Canvas quote group" },
    PriceSummary: { props: dataRef, description: "Daily price summary" },
    PriceHistory: { props: dataRef, description: "OHLCV data with range and display controls" },
    PriceDetail: {
      props: dataRef.extend({ display: z.enum(["table", "line", "candle"]) }),
      description: "Full-screen table or chart populated from a market card",
    },
    Headlines: { props: dataRef, description: "Source-backed headlines" },
    TspDailyIndicators: { props: dataRef, description: "Validated daily OHLCV indicators from a TSP archive replay" },
    Notice: { props: dataRef, description: "Unavailable Source observation" },
    ToolOutcome: { props: dataRef, description: "Concise view of a recorded tool result" },
    ObservationTable: { props: z.object({ count: z.number() }), description: "Validated daily observations from this turn" },
    ObservationRules: { props: z.object({}), description: "Rules for collecting and grouping daily observations" },
    ObservationRows: { props: z.object({}), description: "Table layout for daily observations" },
    DailyObservation: { props: observationFields, description: "One Source-backed daily observation" },
  },
  actions: {},
});

function SourceCaption({ card }: { card: Extract<ResearchMarketCard, { rows: unknown }> }) {
  const t = useText();
  const origin = originLabels.get(card.origin);
  return <p className="research-market-source">{t("日线")} · {card.source} · {t(adjustments.get(card.adjustment) ?? "复权口径未知")}
    {origin ? ` · ${t(origin)}` : ""}</p>;
}

function ToolOutcome() {
  const { tool } = useContext(Context);
  const t = useText();
  if (!tool) return null;
  const market = tool.state === "completed" && isResearchMarketCard(tool.marketCard) ? tool.marketCard : undefined;
  let content: ReactNode;
  if (market && "rows" in market) {
    const last = market.rows.at(-1);
    content = <dl className="tool-outcome-fields">
      <div><dt>{t("标的")}</dt><dd>{market.symbol}</dd></div>
      {last && <div><dt>{t("收盘价")}</dt><dd>{displayNumber(last.close)}</dd></div>}
      {market.kind === "history" && <div><dt>{t("交易日数")}</dt><dd>{market.rows.length}</dd></div>}
      {last && <div><dt>{t("数据日期")}</dt><dd><time dateTime={last.date}>{last.date}</time></dd></div>}
      <div><dt>{t("来源")}</dt><dd>{market.source}{market.origin === "stale-cache" && ` · ${t("旧缓存")}`}</dd></div>
    </dl>;
  } else if (market?.kind === "news" && market.status === "available") {
    content = <p>{market.symbol} · {t("{0} 条", [market.articles.length])}</p>;
  } else if (market?.kind === "unavailable" || market?.kind === "news") {
    content = <p>{t(market.kind === "news" && market.status === "empty" ? "这个区间暂无标的新闻。" : "当前数据不可用，可查看工具执行详情。")}</p>;
  } else {
    const line = tool.result?.text.trimStart().split(/\r?\n/, 1)[0]?.trimEnd() ?? "";
    const characters = Array.from(line);
    const excerpt = characters.length > 200 ? characters.slice(0, 200).join("") + "…" : line;
    content = excerpt ? <p>{excerpt}</p> : <p>{t("没有可显示的结果。")}</p>;
  }
  return <section className="tool-outcome" aria-label={t("工具结果")}>
    {!market && !!tool.result?.text.trim() && <small>{t("输出节选")}</small>}
    {content}
  </section>;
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

function PriceTable({ rows }: { rows: readonly ResearchBar[] }) {
  const t = useText();
  return <div className="research-price-table" tabIndex={0} role="region" aria-label={t("逐日行情表")}>
    <table><thead><tr>{["交易日", "开盘", "最高", "最低", "收盘", "成交量"].map(title => <th key={title} scope="col">{t(title)}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.date}><th scope="row"><time dateTime={row.date}>{row.date}</time></th>
        {[row.open, row.high, row.low, row.close, row.volume].map((number, index) => <td key={index}>{displayNumber(number)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function PricePlots({ rows, mode }: { rows: ResearchBar[]; mode: PlotMode }) {
  const t = useText();
  const hasVolume = rows.some(row => row.volume !== null);
  return <Suspense fallback={<p className="supporting" role="status">{t("图表加载中…")}</p>}>
    <PriceChart rows={rows} candle={mode === "candle"} volume={false} />
    {hasVolume && <><p className="research-market-source">{t("成交量 · 来源原始单位")}</p><PriceChart rows={rows} candle={false} volume /></>}
  </Suspense>;
}

function PriceDetail({ display }: { display: PriceDisplay }) {
  const { card } = useContext(Context);
  if (!card || !("rows" in card)) return null;
  return display === "table" ? <PriceTable rows={card.rows} />
    : <div className="research-expanded-plots"><PricePlots rows={card.rows} mode={display} /></div>;
}

function HistoryView({ card }: { card: Extract<ResearchMarketCard, { rows: unknown }> }) {
  const t = useText();
  const { chart, changeChart } = useContext(Context);
  // Tool results are immutable per card. Keep the plot stable across repeated Session snapshots.
  const [fixedRows] = useState(card.rows);
  const rows = useMemo(() => rowsInRange(fixedRows, chart.range), [fixedRows, chart.range]);
  const mode = chart.mode;
  return <><div className="research-market-controls">
    <div role="group" aria-label={t("行情区间")}>{([["20", "20 日"], ["60", "60 日"], ["all", "全部"]] as const)
      .filter(([value]) => value === "all" || Number(value) < fixedRows.length)
      .map(([value, title]) => <button key={value} type="button" aria-pressed={chart.range === value} onClick={() => changeChart({ ...chart, range: value })}>{t(title)}</button>)}</div>
    <div role="group" aria-label={t("图表类型")}>{plotModes.map(([value, title]) =>
      <button key={value} type="button" aria-pressed={mode === value} onClick={() => changeChart({ ...chart, mode: value })}>{t(title)}</button>)}</div>
  </div>
    <p className="research-market-range">{rows[0]?.date} → {rows.at(-1)?.date} <span>{t("{0} 个交易日", [rows.length])}</span></p>
    <PricePlots rows={rows} mode={mode} />
    <SourceCaption card={card} />
    <details className="research-market-data"><summary>{t("查看逐日数据")}</summary><PriceTable rows={rows} /></details>
  </>;
}

function PriceHistory() {
  const { card } = useContext(Context);
  return card?.kind === "history" ? <HistoryView card={card} /> : null;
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

function QuoteGroup({ title, dataRef: group }: { title: string; dataRef: "watchlist" | "market" }) {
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
  </summary>{body}</details> : body;
}

const { registry } = defineRegistry(catalog, { components: {
  Stack: ({ children }) => <>{children}</>,
  QuoteGroup: ({ props }) => <QuoteGroup {...props} />,
  PriceSummary, PriceHistory, Headlines,
  TspDailyIndicators: function TspDailyIndicators() {
    const { card, dailyGroup, openDailyGroup } = useContext(Context);
    return card?.kind === "tsp-daily" ? <DailyIndicators card={card} selectedGroup={dailyGroup} openGroup={openDailyGroup} /> : null;
  },
  ToolOutcome,
  PriceDetail: ({ props }) => <PriceDetail display={props.display} />,
  Notice: function Notice() {
    const t = useText();
    return <p role="status" className="supporting">{t("当前数据不可用，可查看工具执行详情。")}</p>;
  },
  ObservationTable: function ObservationTable({ props, children }) {
    const t = useText();
    return <section className="research-market-card session-observations" aria-label={t("逐日观察")}>
      <h3>{t("逐日观察")} <small>{t("{0} 条", [props.count])}</small></h3>{children}
    </section>;
  },
  ObservationRules: function ObservationRules() {
    const t = useText();
    return <details className="research-market-data">
      <summary><Icon name="chevron-down" />{t("采集规则")}</summary>
      <ul>
        <li>{t("通过工作区 Source 读取日线。交易日以数据源返回为准。")}</li>
        <li>{t("按标的、交易日、来源和价格口径对齐。同一条观察以最近返回的数据更新。")}</li>
        <li>{t("保留实际零值。缺失成交量显示为「未提供」，沿用来源原始单位。")}</li>
      </ul>
    </details>;
  },
  ObservationRows: function ObservationRows({ children }) {
    const t = useText();
    return <div className="session-observation-rows" tabIndex={0} role="region" aria-label={t("逐日观察表")}>
      <table><thead><tr>{["交易日", "标的", "收盘", "成交量", "来源与口径"].map(title => <th key={title} scope="col">{t(title)}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>;
  },
  DailyObservation: function DailyObservation({ props: row }) {
    const t = useText();
    return <tr data-observation-id={row.id}>
      <th scope="row"><time dateTime={row.date}>{row.date}</time></th>
      <td>{row.symbol}</td><td>{displayNumber(row.close)}</td><td>{row.volume === null ? t("未提供") : displayNumber(row.volume)}</td>
      <td>{row.source} · {t(adjustments.get(row.basis) ?? "口径未知")}</td>
    </tr>;
  },
} });

const cardComponents = { quote: "PriceSummary", history: "PriceHistory", news: "Headlines", unavailable: "Notice", "tsp-daily": "TspDailyIndicators" };
function RenderSpec({ spec }: { spec: Spec }) {
  return <JSONUIProvider registry={registry}><Renderer spec={spec} registry={registry} /></JSONUIProvider>;
}

const toolOutcomeSpec: Spec = { root: "outcome", elements: { outcome: { type: "ToolOutcome", props: { dataRef: "tool-result" } } } };
export function ToolOutcomeCard({ item }: { item: ToolActivity }) {
  return <Context.Provider value={{ tool: item, chart: defaultChartView, changeChart() {} }}>
    <RenderSpec spec={toolOutcomeSpec} />
  </Context.Provider>;
}

export function ResearchObservations({ activity }: { activity: readonly ToolActivity[] }) {
  const spec = useMemo<Spec | null>(() => {
    const rows = new Map<string, z.infer<typeof observationFields>>();
    const completed = activity.filter(item => item.state === "completed" && item.marketCard?.kind === "history")
      .sort((left, right) => (left.result?.capturedAt ?? "").localeCompare(right.result?.capturedAt ?? ""));
    for (const item of completed) {
      const card = item.marketCard;
      if (!isResearchMarketCard(card) || card.kind !== "history") continue;
      for (const row of card.rows) {
        const id = JSON.stringify([card.symbol, row.date, card.source, card.adjustment]);
        rows.set(id, { id, symbol: card.symbol, date: row.date, source: card.source,
          basis: card.adjustment, close: row.close, volume: row.volume });
      }
    }
    if (!rows.size) return null;
    const elements: Spec["elements"] = {
      observations: { type: "ObservationTable", props: { count: rows.size }, children: ["rules", "rows"] },
      rules: { type: "ObservationRules", props: {}, children: [] },
      rows: { type: "ObservationRows", props: {}, children: [...rows.keys()] },
    };
    for (const [id, props] of rows) elements[id] = { type: "DailyObservation", props, children: [] };
    return { root: "observations", elements };
  }, [activity]);
  return spec && <RenderSpec spec={spec} />;
}

export function ResearchCard({ card, view = defaultChartView, changeView, actions, pane = "session", dailyGroup, openDailyGroup }: {
  card: ResearchMarketCard; view?: ChartView; changeView(view: ChartView): void; actions?: ReactNode; pane?: "session" | "canvas";
  dailyGroup?: DailyIndicatorGroup; openDailyGroup?(group: DailyIndicatorGroup): void;
}) {
  const t = useText();
  const title = t(labels[card.kind === "unavailable" ? card.label : card.kind]);
  const type = cardComponents[card.kind];
  const spec = useMemo<Spec>(() => ({ root: "content", elements: { content: { type, props: { dataRef: "tool-result" }, children: [] } } }), [type]);
  const content = <Context.Provider value={{ card, chart: view, changeChart: changeView, dailyGroup, openDailyGroup }}>
    <RenderSpec spec={spec} />
  </Context.Provider>;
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
  const chartRange = defaultChartView.range;
  const rows = useMemo(() => rowsInRange(card.rows, chartRange), [card.rows, chartRange]);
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
    <Context.Provider value={{ card: { ...card, rows }, chart: view, changeChart() {} }}>
      <RenderSpec spec={{ root: "detail", elements: { detail: { type: "PriceDetail", props: { dataRef: "tool-result", display } } } }} />
    </Context.Provider>
  </section>;
}

export function MarketOverviewCards({ rows, portfolio }: { rows: readonly MarketQuote[]; portfolio: string }) {
  const t = useText();
  const watchlist = rows.filter(row => row.group === "watchlist"), market = rows.filter(row => row.group !== "watchlist");
  const spec: Spec = { root: "groups", elements: {
    groups: { type: "Stack", props: {}, children: watchlist.length ? ["watchlist", "market"] : ["market"] },
    watchlist: { type: "QuoteGroup", props: { dataRef: "watchlist", title: portfolio || t("观察组") }, children: [] },
    market: { type: "QuoteGroup", props: { dataRef: "market", title: t("指数") }, children: [] },
  } };
  return <Context.Provider value={{ chart: defaultChartView, changeChart() {}, groups: { watchlist, market } }}><RenderSpec spec={spec} /></Context.Provider>;
}
