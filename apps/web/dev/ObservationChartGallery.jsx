// Browser acceptance uses the same chart components and archived-data shapes as Data settings.
import { ObservationCandleChart } from "../src/components/ObservationCandleChart";
import { ObservationListIntradayChart } from "../src/components/ObservationListIntradayChart";
import { AuctionOverlayResult } from "../src/components/ObservationListAuctionOverlay";
import { ObservationMarketRegimeResult } from "../src/components/ObservationMarketRegime";
import { TextContext, textFor } from "../src/i18n";

export default function ObservationChartGallery({ rows }) {
  const language = new URLSearchParams(location.search).get("data");
  const sample = rows.slice(-20);
  const points = Array.from({ length: 240 }, (_, i) => {
    const m = i + (i < 120 ? 570 : 660);
    return { minute: String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"),
      close: 10 + Math.sin(i / 13) * .3 + i / 500, averageClose: 10 + i / 1000 };
  }).filter((_, i) => i < 60 || i > 70);
  const auction = ["09:15:00", "09:15:30", "09:20:00", "09:24:50", "09:25:00"]
    .map((time, i) => ({ time, price: [10, 10.1, 10.03, 10.16, 10.15][i], matchedQuantity: i * 100 }));
  const window = { start: sample[0].date, end: sample.at(-1).date, sessions: 20, observedStates: 20 };
  return <TextContext.Provider value={textFor(language)}>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 415px), 1fr))", gap: 16 }}>
      <div><ObservationCandleChart rows={sample.map(row => ({ ...row, tradeDate: row.date }))} /></div>
      <div><ObservationListIntradayChart points={points} baseline={10} /></div>
      <AuctionOverlayResult result={{ input: { datasetId: "fixture" }, overlay: { tradeDate: window.end,
        rows: [{ symbol: "DEMO", status: "observed", ambiguous: [], points: auction }] } }} />
      <ObservationMarketRegimeResult result={{ manifestRef: { revision: "a".repeat(64) }, summary: { window, formula: { version: 1 }, stateSwitches: {}, distribution: [], latestPercentiles: [], segments: [] },
        calendar: window, phase: { mode: "causal" }, rows: sample.map(({ date }, i) => ({ tradingDate: date, phaseFutureFields: [],
          regime: { score: 45 + Math.round(Math.sin(i / 2) * 17), state: "range" },
          daily: { breadth: { advances: 1600 + 25 * i, declines: 1900 - 24 * i } } })) }} />
    </div>
  </TextContext.Provider>;
}
