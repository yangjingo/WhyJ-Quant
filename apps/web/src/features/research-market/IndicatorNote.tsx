import type { ResearchTspDaily } from "../../../../../src/types/research-market-card";
import type { TspDailyIndicatorField } from "../../../../../src/types/tsp-daily-indicators";
import { useText } from "../../i18n";
import { indicators, isInitialRsi, kdjWindow, unitFor } from "./daily-indicators";

export function IndicatorNote({ field, value, barCount, volumeUnit }: {
  field: TspDailyIndicatorField;
  value: number | null;
  barCount?: number;
  volumeUnit?: ResearchTspDaily["volumeUnit"];
}) {
  const t = useText();
  const [, format, explanation, period] = indicators[field];
  return <div className="indicator-reading">
    {isInitialRsi(field, value, barCount) && <p>{t("归档首条按公式初始化为 0，尚无前收盘。")}</p>}
    {field.startsWith("rsi_") && <p>{t("相对强弱指数衡量涨跌幅度的相对强弱，取值为 0 到 100。")}</p>}
    {field === "atr_14" && <p>{t("平均真实波幅衡量价格波动大小，含跳空价差。")}</p>}
    <small>{value === null ? t("窗口或输入不足")
      : <>{t("原值")} · {String(value)}{format === "percent" && t("（比率）")}</>}　{t("单位")} · {t(unitFor(field, volumeUnit))}</small>
    <p>{t(explanation, period === undefined ? undefined : [period])} {field.startsWith("kdj_") && t(kdjWindow)}</p>
  </div>;
}
