import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { defineCatalog, type Spec } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { schema } from "@json-render/react/schema";
import { PieChart, RadarChart } from "echarts/charts";
import { TooltipComponent } from "echarts/components";
import { init, use, type EChartsCoreOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { z } from "zod";
import { WHYJ_THEME } from "../../../src/types/theme-colors";
import type { ResearchBar } from "../../../src/types/research-market-card";
import { PriceChart } from "../src/features/research-market/PriceChart";
import "./session-chart-gallery.css";

use([PieChart, RadarChart, TooltipComponent, CanvasRenderer]);

const periods = ["Daily", "Weekly", "Monthly"] as const;
type Period = typeof periods[number];
const data = createContext<ResearchBar[]>([]);

function bucket(date: string, period: Period): string {
  if (period === "Monthly") return date.slice(0, 7);
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0, 10);
}

function aggregate(rows: ResearchBar[], period: Period): ResearchBar[] {
  if (period === "Daily") return rows;
  const groups = new Map<string, ResearchBar>();
  for (const row of rows) {
    const key = bucket(row.date, period);
    const group = groups.get(key);
    groups.set(key, group ? {
      date: row.date, open: group.open, close: row.close,
      high: Math.max(group.high, row.high), low: Math.min(group.low, row.low),
      volume: group.volume === null || row.volume === null ? null : group.volume + row.volume,
    } : { ...row });
  }
  return [...groups.values()];
}

function Candles() {
  const rows = useContext(data);
  const [period, setPeriod] = useState<Period>("Daily");
  const bars = useMemo(() => aggregate(rows, period), [rows, period]);
  return <section className="showcase-candles" aria-label="Multi-period candlesticks">
    <div className="showcase-card-header">
      <h3>Candlestick periods</h3>
      <div role="group" aria-label="Candlestick period">
        {periods.map(item => <button key={item} type="button" aria-pressed={period === item} onClick={() => setPeriod(item)}>{item}</button>)}
      </div>
    </div>
    <p className="showcase-note">{bars.length} {period.toLowerCase()} bars · {rows[0]?.date} → {rows.at(-1)?.date}</p>
    <div role="region" aria-label={period + " OHLC and volume"}>
      <PriceChart rows={bars} candle volume={false} label={period + " candlesticks"} />
      <PriceChart rows={bars} candle={false} volume label={period + " volume"} />
    </div>
  </section>;
}

function Chart({ label, option }: { label: string; option: EChartsCoreOption }) {
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = region.current;
    if (!element) return;
    const chart = init(element);
    chart.setOption(option);
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element);
    return () => { observer.disconnect(); chart.dispose(); };
  }, [option]);
  return <div ref={region} className="showcase-chart" role="img" aria-label={label} />;
}

const moveColors = ["#D87565", "#75A26F", "#A19A87"];
function Moves() {
  const rows = useContext(data);
  const values = useMemo(() => {
    const counts = [0, 0, 0];
    for (let i = 1; i < rows.length; i++) {
      const move = rows[i]!.close - rows[i - 1]!.close;
      const direction = move > 0 ? 0 : move < 0 ? 1 : 2;
      counts[direction] = counts[direction]! + 1;
    }
    return ["Up", "Down", "Flat"].map((name, i) => ({ name, value: counts[i]!, itemStyle: { color: moveColors[i] } }));
  }, [rows]);
  const option = useMemo(() => ({
    animation: false, tooltip: { trigger: "item", renderMode: "richText", confine: true, formatter: "{b}: {c} days ({d}%)" },
    series: [{ type: "pie", radius: ["48%", "77%"], center: ["50%", "50%"], label: { show: false }, data: values }],
  }), [values]);
  return <section className="showcase-moves" aria-label="Closing direction">
    <h3>Closing direction</h3><p className="showcase-note">{rows.length - 1} changes between consecutive closes</p>
    <Chart label="Closing direction pie chart" option={option} />
    <ul className="showcase-legend">
      {values.map(item => <li key={item.name}><i style={{ color: item.itemStyle.color }} />{item.name} <strong>{item.value}</strong></li>)}
    </ul>
  </section>;
}

const metrics = ["Higher close", "Close > open", "Range ≥ 1%", "Volume ≥ 50k", "Higher open"];
const seriesColors = [WHYJ_THEME.gold, "#8BACAD"];
const percent = (hits: number, total: number) => total > 0 ? Math.round(hits * 100 / total) : 0;

function profile(rows: ResearchBar[]): number[] {
  const paired = rows.slice(1);
  const volume = rows.flatMap(row => row.volume === null ? [] : [row.volume]);
  return [
    percent(paired.filter((row, i) => row.close > rows[i]!.close).length, paired.length),
    percent(rows.filter(row => row.close > row.open).length, rows.length),
    percent(rows.filter(row => row.open > 0 && (row.high - row.low) / row.open >= 0.01).length, rows.length),
    percent(volume.filter(value => value >= 50_000).length, volume.length),
    percent(paired.filter((row, i) => row.open > rows[i]!.close).length, paired.length),
  ];
}

function Profile() {
  const rows = useContext(data);
  const option = useMemo(() => ({
    animation: false, color: seriesColors,
    tooltip: { renderMode: "richText", confine: true },
    radar: {
      indicator: metrics.map(name => ({ name, max: 100 })), center: ["50%", "53%"], radius: "60%", splitNumber: 4,
      axisName: { color: "#a6a293", fontSize: 11 }, axisNameGap: 8,
      axisLine: { lineStyle: { color: "#39362f" } }, splitLine: { lineStyle: { color: "#39362f" } },
      splitArea: { show: false },
    },
    series: [{ type: "radar", symbolSize: 5, areaStyle: { opacity: 0.12 },
      data: [{ name: "First 30 days", value: profile(rows.slice(0, 30)) }, { name: "Last 30 days", value: profile(rows.slice(-30)) }] }],
  }), [rows]);
  if (rows.length < 60) return null;
  return <section className="showcase-profile" aria-label="Trading-window profile">
    <h3>Trading-window profile</h3><p className="showcase-note">Share of days meeting each condition · 0–100%</p>
    <Chart label="Trading-window radar chart" option={option} />
    <ul className="showcase-legend">
      {["First 30 days", "Last 30 days"].map((name, i) => <li key={name}><i style={{ color: seriesColors[i] }} />{name}</li>)}
    </ul>
  </section>;
}

const dataRef = z.object({ dataRef: z.literal("daily-bars") });
const catalog = defineCatalog(schema, { components: {
  Gallery: { props: z.object({}), description: "Session charts" },
  Candles: { props: dataRef, description: "Selectable daily, weekly, and monthly candles" },
  Moves: { props: dataRef, description: "Distribution of closing moves" },
  Profile: { props: dataRef, description: "Comparison of the first and last trading windows" },
}, actions: {} });
const { registry } = defineRegistry(catalog, { components: {
  Gallery: ({ children }) => <section className="session-chart-gallery" aria-label="Chart examples">{children}</section>,
  Candles, Moves, Profile,
} });
const spec: Spec = { root: "gallery", elements: {
  gallery: { type: "Gallery", props: {}, children: ["candles", "moves", "profile"] },
  candles: { type: "Candles", props: { dataRef: "daily-bars" } },
  moves: { type: "Moves", props: { dataRef: "daily-bars" } },
  profile: { type: "Profile", props: { dataRef: "daily-bars" } },
} };

export default function SessionChartGallery({ rows }: { rows: ResearchBar[] }) {
  return <data.Provider value={rows}>
    <JSONUIProvider registry={registry}><Renderer spec={spec} registry={registry} /></JSONUIProvider>
  </data.Provider>;
}
