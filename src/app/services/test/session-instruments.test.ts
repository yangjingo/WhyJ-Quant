import { expect, test } from "bun:test";
import { sessionInstruments } from "../session-instruments.ts";

test("session instrument metadata uses provider codes and names", () => {
  expect(sessionInstruments("search_symbols", { details: { rows: [
    { code: "300750.SZ", name: "宁德时代" }, { code: "000001.SZ", name: "平安银行" },
  ] } }, "分析宁德时代近期表现")).toEqual([{ code: "300750.SZ", name: "宁德时代", kind: "security" }]);
  expect(sessionInstruments("akshare_fund_profile", { details: { fund: { code: "022364", name: "Fund fixture" } } }, "Fund")).toEqual([
    { code: "022364.OF", name: "Fund fixture", kind: "fund" },
  ]);
  expect(sessionInstruments("fetch_bars", { details: { symbol: "000300.SH", barCount: 10 } }, "benchmark")).toEqual([]);
  expect(sessionInstruments("fetch_bars", { details: { symbol: "AAPL", barCount: 0 } }, "AAPL")).toEqual([]);
});

test("matches bare stock codes as complete tokens without accepting unrelated search rows", () => {
  const result = { details: { rows: [
    { code: "600519.SH", name: "贵州茅台" }, { code: "000001.SZ", name: "平安银行" },
  ] } };
  const stock = { code: "600519.SH", name: "贵州茅台", kind: "security" } as const;
  expect(sessionInstruments("search_symbols", result, "分析600519近期表现")).toEqual([stock]);
  expect(sessionInstruments("search_symbols", result, "Review (600519.sh).")).toEqual([stock]);
  for (const question of ["分析1600519", "分析6005190", "分析600519.SZ", "Review X600519.SH"]) {
    expect(sessionInstruments("search_symbols", result, question)).toEqual([]);
  }
});
