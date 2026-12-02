import { isAIndexSymbol, normalizeSymbol } from "../../market/symbols.ts";
import type { SessionInstrument } from "../../types/workbench.ts";

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** Project only structured tool evidence. Searches can return unrelated matches. */
export function sessionInstruments(tool: string, value: unknown, question: string): SessionInstrument[] {
  const details = record(record(value)?.details);
  if (!details) return [];
  const query = question.toUpperCase();
  const instrument = (symbol: unknown, display: unknown, kind: SessionInstrument["kind"]): SessionInstrument[] => {
    if (typeof symbol !== "string") return [];
    let code: string;
    try {
      code = normalizeSymbol(kind === "fund" && /^\d{6}$/.test(symbol) ? symbol + ".OF" : symbol);
    } catch { return []; }
    if (code.length > 24 || isAIndexSymbol(code)) return [];
    const name = typeof display === "string" ? display.trim().slice(0, 80) : "";
    return [{ code, ...(name && name !== code && name !== symbol ? { name } : {}), kind }];
  };
  if (tool === "search_symbols" && Array.isArray(details.rows)) {
    const tokens = new Set(query.match(/[A-Z0-9]+(?:[.-][A-Z0-9]+)*/g));
    return details.rows.flatMap(value => {
      const row = record(value);
      if (!row || typeof row.code !== "string" || typeof row.name !== "string") return [];
      const code = row.code.trim().toUpperCase();
      const bare = /^(\d{6})\.(?:SH|SZ|BJ)$/.exec(code)?.[1];
      const name = row.name.trim().toUpperCase();
      return tokens.has(code) || (bare && tokens.has(bare)) || (name.length > 1 && query.includes(name))
        ? instrument(row.code, row.name, "security") : [];
    });
  }
  if (tool === "akshare_fund_profile") {
    const fund = record(details.fund);
    return fund && typeof fund.name === "string" && fund.name.trim() ? instrument(fund.code, fund.name, "fund") : [];
  }
  if ((tool === "fetch_bars" || tool === "fetch_bars_archive") && Number(details.barCount) > 0 ||
      tool === "fetch_snapshot" && record(details.snapshot)?.close !== undefined) {
    return instrument(details.symbol, undefined, "security");
  }
  return [];
}
