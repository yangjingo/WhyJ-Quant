import { useState } from "react";
import { chartScale, displayNumber, linePath, useChartCursor } from "../features/research-market/PriceChart";

type Series = {
  name: string; color: string; values: (number | null | undefined)[];
  dashed?: boolean; breadth?: boolean;
};

export function ObservationLines({ label, labels, seconds, series }: {
  label: string; labels: string[]; seconds?: number[]; series: Series[];
}) {
  const [hidden, hide] = useState<string[]>([]);
  const n = labels.length;
  const span = seconds ? 600 : Math.max(1, n - 1);
  const x = (i: number) => seconds?.[i] ?? (n === 1 ? .5 : i);
  const { cursor, controls, pointer } = useChartCursor(n, f => seconds
    ? seconds.reduce((best, s, i) => Math.abs(s - f * span) < Math.abs(seconds[best]! - f * span) ? i : best, 0)
    : Math.round(f * (n - 1)));
  const values = series.flatMap(s => s.values).filter(v => v != null);
  if (!n || !values.length) return null;
  const breadth = series.filter(s => s.breadth);
  // Keep breadth ticks integral and separate from the fixed 0–100 score scale.
  const max = breadth.length ? Math.ceil(Math.max(1, ...breadth.flatMap(s => s.values).filter(v => v != null)) / 2) * 2 : 0;
  const { grid, y } = max ? chartScale(0, 100) : chartScale(Math.min(...values), Math.max(...values));
  const ticks = seconds ? [[0, "09:15"], [300, "09:20"], [600, "09:25"]] as const
    : [...new Set([0, Math.floor(n / 2), n - 1])].map(i => [x(i), labels[i]!.slice(-5)] as const);
  const visible = series.filter(s => !hidden.includes(s.name));
  return <>
    {series.length > 1 && <div className="observation-legend">
      {series.map(s => <button type="button" key={s.name} style={{ color: s.color }} aria-pressed={!hidden.includes(s.name)}
        onClick={() => hide(hidden.includes(s.name) ? hidden.filter(h => h !== s.name) : [...hidden, s.name])}>
        {max && !s.breadth ? "← " : ""}{s.name}{s.breadth && " →"}
      </button>)}
    </div>}
    <div className={max ? "market-plot observation-regime-chart" : "market-plot observation-list-intraday-chart"} role="img" aria-label={label} {...controls}>
      <svg width="100%" height="100%" overflow="visible" fill="var(--muted)" fontSize="11" {...pointer}>
        {grid}
        {max > 0 && [0, 50, 100].map(v =>
          <text key={v} x="100%" dx="6" y={y(v) + "%"} dy="4">{v * max / 100}</text>)}
        {ticks.map(([pos, text]) => <text key={pos} x={pos * 100 / span + "%"} y="100%" dy="17" textAnchor="middle">{text}</text>)}
        {seconds && series[0]!.values.map((v, i) => v != null &&
          <circle key={i} cx={x(i) * 100 / span + "%"} cy={y(v) + "%"} r="2" fill={series[0]!.color} />)}
        <svg viewBox={`0 0 ${span} 100`} preserveAspectRatio="none" overflow="visible">
          {visible.map(s => <path key={s.name} d={linePath(s.values, x, s.breadth ? v => y(v * 100 / max) : y)}
            fill="none" stroke={s.color} strokeWidth={s.values.filter(v => v != null).length === 1 ? 5 : 2} strokeLinecap="round" strokeDasharray={s.dashed ? "5 4" : undefined}
            vectorEffect="non-scaling-stroke" />)}
          {labels[cursor] && <line x1={x(cursor)} x2={x(cursor)} y2="100" stroke="var(--muted)" vectorEffect="non-scaling-stroke" />}
        </svg>
      </svg>
      {labels[cursor] && <output>{labels[cursor]}{visible.map(s =>
        <span key={s.name}> · {s.name} {displayNumber(s.values[cursor] ?? null)}</span>)}</output>}
    </div>
  </>;
}
