import { expect, test } from "bun:test";
import { projectResearchMarketCard, redactResearchMarketCard } from "../research-market-card.ts";
import { isResearchMarketCard, type ResearchTspDaily } from "../../../types/research-market-card.ts";
import { TSP_DAILY_INDICATOR_FIELDS } from "../../../types/tsp-daily-indicators.ts";

test("daily summary preserves zero volume, source, and the price date", () => {
  const dto = projectResearchMarketCard("fetch_snapshot", { details: {
    symbol: "600519.SH", adjustment: "unadjusted",
    snapshot: { date: "2026-10-23", open: 100, high: 103, low: 99, close: 101, volume: 0, source: "akshare", origin: "stale-cache" },
  } }, [], false);
  expect(isResearchMarketCard(dto)).toBe(true);
  expect(dto).toMatchObject({ kind: "quote", source: "akshare", origin: "stale-cache", rows: [{ date: "2026-10-23", close: 101, volume: 0 }] });
});

test("a failed or unavailable built-in result yields a scoped notice", () => {
  expect(projectResearchMarketCard("fetch_bars", { details: { symbol: "AAPL" } }, [], false)).toEqual({ kind: "unavailable", label: "history" });
  expect(projectResearchMarketCard("research_news", {}, [], true)).toEqual({ kind: "unavailable", label: "news" });
  expect(projectResearchMarketCard("other_tool", {}, [], true)).toBeUndefined();
  expect(isResearchMarketCard({ kind: "quote", symbol: "AAPL", rows: [null] })).toBe(false);
  expect(isResearchMarketCard({ kind: "news", symbol: "AAPL", status: { toString: null }, articles: [] })).toBe(false);
});

test("headline projection uses bounded display fields and drops unsafe or credential-bearing links", () => {
  const publishedAt = "2026-10-23T07:00:00Z";
  const article = (url: string) => ({ title: "Title", publishedAt, origins: [{ publisher: "Publisher", url }] });
  const dto = projectResearchMarketCard("research_news", { details: { symbol: "AAPL", news: {
    status: "available", articles: [article("javascript:alert(1)"), article("https://example.com/secret"), article("https://example.com/public")],
  } } }, ["secret"], false);
  expect(dto).toEqual({ kind: "news", symbol: "AAPL", status: "available",
    articles: [{ title: "Title", publishedAt, publisher: "Publisher", url: "https://example.com/public" }] });
});

test("later path discovery hides affected cards and retains unaffected references", () => {
  const path = String.raw`C:\private\report.html`;
  const article = { title: "Report " + path, publishedAt: "2026-10-23T07:00:00Z", origins: [{ publisher: "Source", url: "https://example.org/news" }] };
  const card = projectResearchMarketCard("research_news", { details: { symbol: "AAPL", news: { status: "available", articles: [article] } } }, [], false)!;
  expect(card.kind).toBe("news");
  expect(redactResearchMarketCard(card, ["/unrelated/report.html"])).toBe(card);
  expect(redactResearchMarketCard(card, [path])).toEqual({ kind: "unavailable", label: "news" });
  expect(card.kind).toBe("news");
});

test("TSP daily card preserves all fields and rejects partial or malformed replays", () => {
  const values = Object.fromEntries(TSP_DAILY_INDICATOR_FIELDS.map(field => [field, null])) as ResearchTspDaily["values"];
  values.rsi_14 = 0;
  const details: ResearchTspDaily = {
    kind: "tsp-daily", symbol: "600519.SH", source: "tushare", adjustment: "none", volumeUnit: "hand",
    firstDate: "2026-06-01", date: "2026-06-01", barCount: 1, archiveRevision: "a".repeat(64),
    formulaVersion: 1, formulaRevision: "b".repeat(40),
    values,
  };
  const project = (overrides = {}) => projectResearchMarketCard("replay_tsp_daily_indicators", { details: { ...details, ...overrides } }, [], false);
  expect(project()).toEqual(details);
  expect(isResearchMarketCard(project())).toBe(true);
  const unavailable = { kind: "unavailable", label: "tsp-daily" } as const;
  expect(project({ values: { rsi_14: 0 } })).toEqual(unavailable);
  expect(project({ values: { ...details.values, ma5: Infinity } })).toEqual(unavailable);
  expect(project({ values: { ...details.values, extra: 5 } })).toEqual(unavailable);
  expect(project({ archiveRevision: "../archive" })).toEqual(unavailable);
});
