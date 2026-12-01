import { useEffect, useRef, useState } from "react";
import { useText } from "../../i18n";
import { init, use, type EChartsType } from "echarts/core";
import { BarChart, CandlestickChart, LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { ResearchBar } from "../../../../../src/types/research-market-card";

use([BarChart, CandlestickChart, LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

export function PriceChart({ rows, candle, volume, label }: { rows: ResearchBar[]; candle: boolean; volume: boolean; label?: string }) {
  const t = useText();
  const region = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = region.current;
    if (!element) return;
    let chart: EChartsType | undefined;
    let observer: ResizeObserver | undefined;
    try {
      const style = getComputedStyle(element);
      const color = (name: string) => style.getPropertyValue(name).trim();
      const accent = color("--interaction-accent");
      chart = init(element);
      chart.setOption({
        animation: false,
        grid: { left: 50, right: 15, top: 10, bottom: 23 },
        tooltip: { trigger: "axis", renderMode: "richText", confine: true },
        xAxis: { type: "category", data: rows.map(row => row.date), axisLabel: { hideOverlap: true,
          formatter: (date: string) => date.slice(5), color: color("--muted") } },
        yAxis: { type: "value", scale: !volume, splitNumber: volume ? 1 : 3, axisLabel: { show: !volume, color: color("--muted") },
          splitLine: { lineStyle: { color: color("--line") } } },
        series: volume ? [{ type: "bar", name: t("成交量"), data: rows.map(row => row.volume), itemStyle: { color: color("--muted") } }]
          : candle ? [{ type: "candlestick", name: t("日 K"), data: rows.map(row => [row.open, row.close, row.low, row.high]),
            itemStyle: { color: color("--red"), color0: color("--green"), borderColor: color("--red"), borderColor0: color("--green") } }]
          : [{ type: "line", name: t("收盘价"), data: rows.map(row => row.close), showSymbol: rows.length === 1,
            lineStyle: { width: 1.5, color: accent }, itemStyle: { color: accent } }],
      });
      observer = new ResizeObserver(() => chart?.resize());
      observer.observe(element);
    } catch { setFailed(true); }
    return () => { observer?.disconnect(); chart?.dispose(); };
  }, [rows, candle, volume, t]);
  return <>{failed && <p className="supporting" role="status">{t("图表无法显示，可查看数据表。")}</p>}
    <div ref={region} hidden={failed} className={volume ? "research-market-volume" : "research-market-chart"} role="img"
      aria-label={label ?? t(volume ? "日成交量" : candle ? "日 K 线" : "日收盘价趋势")} /></>;
}
