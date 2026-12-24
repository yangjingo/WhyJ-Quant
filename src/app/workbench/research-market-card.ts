import { loadDataset } from "../../storage/index.ts";
import type { DatasetRef } from "../../types/data.ts";
import {
  isResearchMarketCard, RESEARCH_BAR_LIMIT, RESEARCH_HEADLINE_LIMIT, researchNewsUrl,
  type ResearchBar, type ResearchMarketCard,
} from "../../types/research-market-card.ts";
import { redactModelText } from "./redaction.ts";

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function bar(value: unknown): ResearchBar | undefined {
  const row = record(value);
  if (!row || typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return;
  const { date, open, high, low, close, volume } = row;
  if (typeof open !== "number" || typeof high !== "number" || typeof low !== "number" || typeof close !== "number"
    || ![open, high, low, close].every(Number.isFinite) || low > Math.min(open, close) || high < Math.max(open, close)
    || high < low) return;
  return { date, open, high, low, close, volume: typeof volume === "number" && Number.isFinite(volume) && volume >= 0 ? volume : null };
}

/** A later tool can identify a protected path in an earlier card. Never rewrite a URL or a source identifier. */
export function redactResearchMarketCard(card: ResearchMarketCard, secrets: readonly string[]): ResearchMarketCard {
  if (!secrets.length || card.kind === "unavailable") return card;
  const protectedField = (value: unknown): boolean => typeof value === "string"
    ? secrets.some(secret => !!secret && value.includes(secret))
    : value !== null && typeof value === "object" && Object.values(value).some(protectedField);
  return protectedField(card) ? { kind: "unavailable", label: card.kind } : card;
}

export function projectResearchMarketCard(
  tool: string, result: unknown, secrets: readonly string[], failed: boolean,
): ResearchMarketCard | undefined {
  const kind = tool === "fetch_bars" ? "history" : tool === "fetch_snapshot" ? "quote" : tool === "research_news" ? "news"
    : tool === "replay_tsp_daily_indicators" ? "tsp-daily" : undefined;
  if (!kind) return;
  const unavailable = { kind: "unavailable", label: kind } as const;
  const details = record(record(result)?.details);
  if (failed || !details) return unavailable;
  const text = (value: unknown, limit: number) => typeof value === "string" ? redactModelText(value, secrets).trim().slice(0, limit) : "";

  const symbol = text(details.symbol, 48);
  if (!symbol) return unavailable;

  if (kind === "tsp-daily") {
    const { adjustment, volumeUnit, firstDate, date, barCount, archiveRevision, formulaVersion, formulaRevision, values } = details;
    const card = { kind, symbol, source: text(details.source, 80), adjustment, volumeUnit, firstDate, date, barCount,
      archiveRevision, formulaVersion, formulaRevision, values };
    return isResearchMarketCard(card) && redactModelText(card.archiveRevision, secrets) === card.archiveRevision
      && redactModelText(card.formulaRevision, secrets) === card.formulaRevision ? card : unavailable;
  }

  if (kind === "news") {
    const news = record(details.news);
    const status = news?.status;
    if (status !== "available" && status !== "empty" && status !== "outside-window" && status !== "unavailable") return unavailable;
    const articles = (Array.isArray(news?.articles) ? news.articles : []).flatMap(item => {
      const article = record(item);
      const title = text(article?.title, 240);
      const publishedAt = text(article?.publishedAt, 32);
      if (!title || !Number.isFinite(Date.parse(publishedAt)) || !Array.isArray(article?.origins)) return [];
      for (const item of article.origins) {
        const origin = record(item);
        const url = origin?.url;
        const publisher = text(origin?.publisher, 100);
        if (publisher && typeof url === "string" && redactModelText(url, secrets) === url && researchNewsUrl(url))
          return [{ title, publisher, publishedAt, url }];
      }
      return [];
    }).slice(0, RESEARCH_HEADLINE_LIMIT);
    return { kind, symbol, status: status === "available" && !articles.length ? "unavailable" : status, articles };
  }

  const dataset = record(details.dataset);
  const quote = record(details.snapshot);
  let rows: ResearchBar[] = [];
  if (kind === "quote") {
    const row = bar(quote);
    if (row) rows = [row];
  } else if (dataset) {
    try {
      rows = loadDataset(dataset as unknown as DatasetRef).slice(-RESEARCH_BAR_LIMIT)
        .flatMap(value => { const row = bar(value); return row ? [row] : []; });
    } catch { return unavailable; }
  }
  const source = text(kind === "quote" ? quote?.source : dataset?.source, 80);
  if (!rows.length || !source) return unavailable;
  return { kind, symbol, source, rows, origin: text(kind === "quote" ? quote?.origin : details.origin, 40),
    adjustment: text(dataset?.adjustment ?? details.adjustment, 40) };
}
