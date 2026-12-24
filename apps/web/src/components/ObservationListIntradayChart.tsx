import { useText } from "../i18n";
import { ObservationLines } from "./ObservationLines";
import type { ObservationListRowsPreview } from "../client/contract";

type IntradayPoints = NonNullable<ObservationListRowsPreview["rows"][number]["metrics"]["intraday"]>["points"];

const minutes = [9 * 60 + 30, 13 * 60].flatMap(start => Array.from({ length: 120 }, (_, offset) => {
  const minute = start + offset;
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}));

export function ObservationListIntradayChart({ points, baseline }: { points: IntradayPoints; baseline?: number }) {
  const t = useText();
  const prices = new Map(points.map(point => [point.minute, point]));
  return <ObservationLines label={t("WHYJ 分时收盘和累计均价")} labels={minutes} series={[
    { name: t("收盘"), color: "var(--text)", values: minutes.map(m => prices.get(m)?.close) },
    { name: t("累计均价"), color: "var(--gold)", values: minutes.map(m => prices.get(m)?.averageClose) },
    ...(baseline === undefined ? [] : [
      { name: t("图表基准"), color: "var(--muted)", values: minutes.map(() => baseline), dashed: true },
    ]),
  ]} />;
}
