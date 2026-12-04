/** Fields from the pinned TSP daily OHLCV calculation. */
export const TSP_DAILY_INDICATOR_FIELDS = [
  "prev_close", "change_pct", "change_amount", "amplitude",
  "ma5", "ma10", "ma20", "ma30", "ma60", "ema5", "ema10", "ema20", "ema30", "ema60",
  "macd_dif", "macd_dea", "macd_hist", "boll_upper", "boll_lower", "kdj_k", "kdj_d", "kdj_j", "atr_14",
  "vol_ma5", "vol_ma10", "vol_ratio_5d", "high_60d", "low_60d",
  "momentum_5d", "momentum_10d", "momentum_20d", "momentum_30d", "momentum_60d",
  "annual_vol_20d", "rsi_6", "rsi_14", "rsi_24",
] as const;

export type TspDailyIndicatorField = typeof TSP_DAILY_INDICATOR_FIELDS[number];
