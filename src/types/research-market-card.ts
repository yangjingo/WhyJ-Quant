/** App-owned, size-limited projection of an existing Source tool result. */
export interface ResearchBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface ResearchHeadline {
  title: string;
  publisher: string;
  publishedAt: string;
  url: string;
}

export type ResearchMarketCard =
  | { kind: "quote" | "history"; symbol: string; source: string; origin: string; adjustment: string; rows: ResearchBar[] }
  | { kind: "news"; symbol: string; status: "available" | "empty" | "outside-window" | "unavailable"; articles: ResearchHeadline[] }
  | { kind: "unavailable"; label: "quote" | "history" | "news" };

export const RESEARCH_BAR_LIMIT = 120;
export const RESEARCH_HEADLINE_LIMIT = 8;

export function researchNewsUrl(value: string): boolean {
  if (value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch { return false; }
}

/** Ignore a bad card without rejecting the surrounding conversation snapshot. */
export function isResearchMarketCard(value: unknown): value is ResearchMarketCard {
  const record = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
  const text = (item: unknown, max: number): item is string => typeof item === "string" && item.length <= max;
  const finite = (item: unknown): item is number => typeof item === "number" && Number.isFinite(item);
  if (!record(value)) return false;
  if (value.kind === "unavailable") return value.label === "quote" || value.label === "history" || value.label === "news";
  if (!text(value.symbol, 48) || !value.symbol.length) return false;
  if (value.kind === "news") return (value.status === "available" || value.status === "empty" || value.status === "outside-window" || value.status === "unavailable")
    && Array.isArray(value.articles) && value.articles.length <= RESEARCH_HEADLINE_LIMIT && value.articles.every(article => record(article)
      && text(article.title, 240) && text(article.publisher, 100) && text(article.publishedAt, 32)
      && Number.isFinite(Date.parse(article.publishedAt)) && text(article.url, 2048) && researchNewsUrl(article.url));
  return (value.kind === "quote" || value.kind === "history") && text(value.source, 80) && text(value.origin, 40) && text(value.adjustment, 40)
    && Array.isArray(value.rows) && value.rows.length > 0 && value.rows.length <= (value.kind === "quote" ? 1 : RESEARCH_BAR_LIMIT)
    && value.rows.every(row => record(row) && text(row.date, 10) && /^\d{4}-\d{2}-\d{2}$/.test(row.date)
      && finite(row.open) && finite(row.high) && finite(row.low) && finite(row.close)
      && row.low <= Math.min(row.open, row.close) && row.high >= Math.max(row.open, row.close)
      && (row.volume === null || finite(row.volume) && row.volume >= 0));
}
