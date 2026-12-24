import { useText } from "../i18n";
import type { ObservationListRowsPreview } from "../client/contract";
import { PriceChart } from "../features/research-market/PriceChart";

type Candles = NonNullable<ObservationListRowsPreview["rows"][number]["observations"]["dailyCandles"]>;

export function ObservationCandleChart({ rows }: { rows: Candles["rows"] }) {
  const t = useText();
  return <PriceChart candle volume={false} label={t("供应商日 K 蜡烛图")} className="observation-list-candle-chart"
    rows={rows.map(row => ({ ...row, date: row.tradeDate }))} />;
}
