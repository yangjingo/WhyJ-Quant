import { useState, type PointerEvent } from "react";
import { useText } from "../../i18n";
import type { ResearchBar } from "../../../../../src/types/research-market-card";

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
export const displayNumber = (value: number | null) => value === null ? "—" : numberFormat.format(value);

export function PriceChart({ rows, candle, volume, label }: { rows: ResearchBar[]; candle: boolean; volume: boolean; label?: string }) {
  const t = useText();
  const [cursor, select] = useState(-1);
  const n = rows.length;
  if (!n) return null;
  const low = volume ? 0 : Math.min(...rows.map(r => candle ? r.low : r.close));
  const high = Math.max(...rows.map(r => volume ? r.volume ?? 0 : candle ? r.high : r.close));
  const y = (value: number) => high === low ? (volume ? 100 : 50) : 100 * ((high - value) / (high - low));
  const width = Math.min(.68, n / 10);
  const point = rows[cursor];
  const ticks = new Set([high, high / 2 + low / 2, low]);
  const inspect = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    select(Math.min(n - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * n))));
  };
  return <div className={volume ? "research-market-volume" : "research-market-chart"} role="img" tabIndex={0}
    aria-label={label ?? t(volume ? "日成交量" : candle ? "日 K 线" : "日收盘价趋势")}
    onBlur={() => select(-1)} onPointerLeave={event => { if (event.pointerType !== "touch") select(-1); }}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      select(event.key === "ArrowLeft" ? (cursor <= 0 ? n - 1 : cursor - 1) : (cursor + 1) % n);
    }}>
    <svg width="100%" height="100%" overflow="visible" fill="var(--muted)" fontSize="11" onPointerMove={inspect} onPointerDown={inspect}>
      {!volume && [...ticks].map(value => <g key={value}>
        <line y1={y(value) + "%"} y2={y(value) + "%"} x2="100%" stroke="var(--line)" />
        <text x="-6" y={y(value) + "%"} dy="4" textAnchor="end" lengthAdjust="spacingAndGlyphs"
          textLength={displayNumber(value).length > 7 ? 48 : undefined}>{displayNumber(value)}</text>
      </g>)}
      {[...new Set([0, Math.floor(n / 2), n - 1])].map(i =>
        <text key={i} x={(i + .5) / n * 100 + "%"} y="100%" dy="17" textAnchor="middle">{rows[i]!.date.slice(5)}</text>)}
      <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" overflow="visible">
        {volume ? rows.map((r, i) => r.volume !== null &&
          <rect key={i} x={i + .5 - width / 2} width={width} y={y(r.volume)} height={100 - y(r.volume)} />)
          : candle ? rows.map((r, i) => <g key={i} color={r.close >= r.open ? "var(--red)" : "var(--green)"}>
            <line x1={i + .5} x2={i + .5} y1={y(r.high)} y2={y(r.low)} stroke="currentColor" vectorEffect="non-scaling-stroke" />
            <rect fill="currentColor" x={i + .5 - width / 2} width={width} y={y(Math.max(r.open, r.close))}
              height={Math.max(.8, Math.abs(y(r.open) - y(r.close)))} />
          </g>) : <path d={"M" + rows.map((r, i) => [i + .5, y(r.close)]).join("L") + "h0"} fill="none"
            stroke="var(--interaction-accent)" strokeWidth={n === 1 ? 5 : 2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        {point && <line x1={cursor + .5} x2={cursor + .5} y2="100" stroke="var(--muted)" vectorEffect="non-scaling-stroke" />}
      </svg>
    </svg>
    {point && <output>{point.date} · {volume ? displayNumber(point.volume) : <>
      {candle && <>{t("开盘")} {displayNumber(point.open)} · {t("最高")} {displayNumber(point.high)} · {t("最低")} {displayNumber(point.low)} · </>}
      {t("收盘")} {displayNumber(point.close)}</>}</output>}
  </div>;
}
