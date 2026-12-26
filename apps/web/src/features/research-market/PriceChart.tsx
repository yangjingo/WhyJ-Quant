import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { useText } from "../../i18n";
import type { ResearchBar } from "../../../../../src/types/research-market-card";

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
export const displayNumber = (value: number | null) => value === null ? "—" : numberFormat.format(value);

export function rowsInRange(rows: ResearchBar[], range: "20" | "60" | "all") {
  return range === "all" ? rows : rows.slice(-Number(range));
}

export function useChartCursor(n: number, indexAt: (fraction: number) => number, onSelect?: (index: number) => void) {
  const [cursor, select] = useState(-1);
  const inspect = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const index = indexAt(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)));
    select(index);
    if (event.type === "pointerdown") onSelect?.(index);
  };
  return {
    cursor, pointer: { onPointerMove: inspect, onPointerDown: inspect },
    controls: {
      tabIndex: 0, onBlur: () => select(-1),
      onPointerLeave: (event: PointerEvent) => { if (event.pointerType !== "touch") select(-1); },
      onKeyDown(event: KeyboardEvent) {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const next = event.key === "ArrowLeft" ? (cursor <= 0 || cursor >= n ? n - 1 : cursor - 1) : (cursor + 1) % n;
        select(next);
        onSelect?.(next);
      },
    },
  };
}

export function chartScale(low: number, high: number) {
  const y = (value: number) => high === low ? 50 : 100 * ((high - value) / (high - low));
  const grid = [...new Set([high, high / 2 + low / 2, low])].map(value => <g key={value}>
    <line y1={y(value) + "%"} y2={y(value) + "%"} x2="100%" stroke="var(--line)" />
    <text x="-6" y={y(value) + "%"} dy="4" textAnchor="end" lengthAdjust="spacingAndGlyphs"
      textLength={displayNumber(value).length > 7 ? 48 : undefined}>{displayNumber(value)}</text>
  </g>);
  return { y, grid };
}

export function linePath(values: (number | null | undefined)[], x: (index: number) => number, y: (value: number) => number) {
  // A missing slot starts a new segment. Round caps keep even a single observation visible.
  return values.map((v, i) => v == null ? "" : (values[i - 1] == null ? "M" : "L") +
    x(i) + "," + y(v) + (values[i + 1] == null ? "h0" : "")).join("");
}

export function PriceChart({ rows, candle, volume, label, className, onSelectDate }: {
  rows: ResearchBar[]; candle: boolean; volume: boolean; label?: string; className?: string; onSelectDate?(date: string): void;
}) {
  const t = useText();
  const n = rows.length;
  const { cursor, pointer, controls } = useChartCursor(n, f => Math.min(n - 1, Math.floor(f * n)), index => onSelectDate?.(rows[index]!.date));
  if (!n) return null;
  const low = volume ? 0 : Math.min(...rows.map(r => candle ? r.low : r.close));
  const high = Math.max(...rows.map(r => volume ? r.volume ?? 0 : candle ? r.high : r.close));
  const { y, grid } = volume ? { y: (v: number) => high ? 100 - v / high * 100 : 100, grid: null } : chartScale(low, high);
  const width = Math.min(.68, n / 10);
  const point = rows[cursor];
  return <div className={"market-plot " + (className ?? (volume ? "research-market-volume" : "research-market-chart"))} role="img" {...controls}
    aria-label={label ?? t(volume ? "日成交量" : candle ? "日 K 线" : "日收盘价趋势")}>
    <svg width="100%" height="100%" overflow="visible" fill="var(--muted)" fontSize="11" {...pointer}>
      {grid}
      {[...new Set([0, Math.floor(n / 2), n - 1])].map(i =>
        <text key={i} x={(i + .5) / n * 100 + "%"} y="100%" dy="17" textAnchor="middle">{rows[i]!.date.slice(5)}</text>)}
      <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" overflow="visible">
        {volume ? rows.map((r, i) => r.volume !== null &&
          <rect key={i} x={i + .5 - width / 2} width={width} y={y(r.volume)} height={100 - y(r.volume)} />)
          : candle ? rows.map((r, i) => <g key={i} color={r.close >= r.open ? "var(--red)" : "var(--green)"}>
            <line x1={i + .5} x2={i + .5} y1={y(r.high)} y2={y(r.low)} stroke="currentColor" vectorEffect="non-scaling-stroke" />
            <rect fill="currentColor" x={i + .5 - width / 2} width={width} y={y(Math.max(r.open, r.close))}
              height={Math.max(.8, Math.abs(y(r.open) - y(r.close)))} />
          </g>) : <path d={linePath(rows.map(r => r.close), i => i + .5, y)} fill="none"
            stroke="var(--interaction-accent)" strokeWidth={n === 1 ? 5 : 2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        {point && <line x1={cursor + .5} x2={cursor + .5} y2="100" stroke="var(--muted)" vectorEffect="non-scaling-stroke" />}
      </svg>
    </svg>
    {point && <output>{point.date} · {volume ? displayNumber(point.volume) : <>
      {candle && <>{t("开盘")} {displayNumber(point.open)} · {t("最高")} {displayNumber(point.high)} · {t("最低")} {displayNumber(point.low)} · </>}
      {t("收盘")} {displayNumber(point.close)}</>}</output>}
  </div>;
}
