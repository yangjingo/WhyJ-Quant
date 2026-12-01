import { expect, test } from "bun:test";
import { projectResearchMarketCard } from "../research-market-card.ts";
import { isResearchMarketCard } from "../../../types/research-market-card.ts";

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
