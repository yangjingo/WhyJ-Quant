import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ToolHistory } from "../src/components/ToolHistory";
import { renderToStaticMarkup as render } from "./fixtures/render";
import type { ResearchBar, ResearchTspDaily } from "../../../src/types/research-market-card";
import { TSP_DAILY_INDICATOR_FIELDS } from "../../../src/types/tsp-daily-indicators";
import type { ToolActivity } from "../src/client/contract";
import { ExpandedPriceView, ResearchCard, ResearchObservations } from "../src/features/research-market/Cards";

const bar: ResearchBar = { date: "2026-01-01", open: 100, high: 2000, low: 0, close: 100, volume: null };
const history = { kind: "history" as const, symbol: "SPY", source: "fixture", origin: "cache", adjustment: "unadjusted", rows: [bar] };
const capture = (id: string, capturedAt: string, marketCard = history): ToolActivity => ({
  id, marketCard, name: "fetch_bars", state: "completed", result: { capturedAt, text: "", truncated: false, omittedBlocks: 0 },
});

test("newest capture wins by instant and observation identity, independent of arrival order", () => {
  const recent = "2026-03-01T10:30:00Z", prior = "2026-03-01T16:30:00+08:00";
  const corrected = capture("correction", recent, { ...history, rows: [{ ...bar, close: 1234.1234567, volume: 0 }] });
  const old = capture("old", prior);
  for (const ordered of [[old, corrected], [corrected, old]]) {
    const html = render(<ResearchObservations activity={[...ordered,
      capture("other-source", prior, { ...history, source: "other" }),
      capture("other-adjustment", prior, { ...history, adjustment: "forward-adjusted" }),
      capture("other-symbol", prior, { ...history, symbol: "QQQ" }),
      capture("other-date", prior, { ...history, rows: [{ ...bar, date: "2026-01-02", close: 0 }] }),
    ]} />);
    expect(html.match(/data-observation-id=/g)).toHaveLength(5);
    expect(html).toContain("5 条");
    expect(html).toContain("<td>1,234.123457</td><td>0</td>");
    expect(html).toContain("<td>0</td><td>未提供</td>");
    expect(html).toContain("采集规则");
    expect(html).toContain("other · 未复权");
    expect(html).toContain("fixture · 前复权");
  }
  expect(render(<ResearchObservations activity={[
    { ...old, state: "failed" }, capture("undated", "bad date"), capture("invalid", recent, { ...history, rows: [{ ...bar, low: 1999 }] }),
  ]} />)).toBe("");
});

for (const range of ["20", "60", "all"] as const) test(`Session, Canvas and expanded history preserve the ${range} range`, () => {
  const rows = Array.from({ length: 90 }, (_, i) => ({ ...bar, date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10) }));
  const card = { ...history, rows }, view = { range, mode: "candle" as const };
  const expected = rows.slice(range === "all" ? 0 : -Number(range)).map(row => row.date);
  for (const pane of ["session", "canvas"] as const) {
    const html = render(<ResearchCard card={card} pane={pane} view={view} changeView={() => {}} />);
    expect([...html.matchAll(/<time dateTime="([^"]+)"/g)].map(match => match[1])).toEqual(expected);
    expect(html).toContain('aria-pressed="true">K 线');
    expect(html).toContain("fixture · 未复权");
  }
  const expanded = render(<ExpandedPriceView card={card} view={view} onClose={() => {}} />);
  expect(expanded).toContain(expected.length + " 个交易日");
  expect(expanded).toContain('aria-pressed="true">K 线');
  expect(expanded).toContain("fixture · 未复权");
});

test("all six TSP cards share the 37 indicator values and source dates with their Canvas details", () => {
  const values = Object.fromEntries(TSP_DAILY_INDICATOR_FIELDS.map((field, i) => [field, i === 8 ? null : i])) as ResearchTspDaily["values"];
  const card: ResearchTspDaily = { kind: "tsp-daily", values, symbol: "SPY", source: "TSP", adjustment: "none", volumeUnit: "share",
    firstDate: "2026-01-01", date: "2026-03-31", barCount: 90, archiveRevision: "a".repeat(64), formulaVersion: 1, formulaRevision: "b".repeat(40) };
  const session = render(<ResearchCard card={card} changeView={() => {}} />);
  const fields = (html: string) => new Map([...html.matchAll(/data-indicator="([^"]+)"[^>]*>([^<]*)</g)].map(match => [match[1], match[2]]));
  const summaries = fields(session);
  expect(session.match(/data-indicator-group=/g)).toHaveLength(6);
  const tables = parseHTML(session).document.querySelectorAll(".tsp-daily-card table");
  expect(Array.from(tables, table => table.querySelectorAll("tbody tr").length)).toEqual([4, 10, 9, 6, 3, 5]);
  expect(session).toContain("成交量单位");
  expect(session).toContain("股");
  expect(session).not.toContain("tsp-indicator-note");
  expect(summaries.size).toBe(37);
  expect(summaries.get("prev_close")).toBe("0");
  expect(summaries.get("ma60")).toBe("—");
  const details = new Map();
  for (const group of ["price", "averages", "oscillators", "volatility", "volume", "momentum"] as const) {
    const panel = render(<ResearchCard card={card} dailyGroup={group} pane="canvas" changeView={() => {}} />);
    expect(panel).toContain('data-indicator-group="' + group + '"');
    expect(panel).toContain(card.date);
    expect(panel).toContain(card.archiveRevision);
    expect(panel).toContain(card.formulaRevision);
    expect(panel).toContain("tsp-indicator-note");
    for (const [field, value] of fields(panel)) details.set(field, value);
  }
  expect(details).toEqual(summaries);
});

test("a correction refreshes the selected range while a different tool keeps its open disclosure", async () => {
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  const globals = { window, document, IS_REACT_ACT_ENVIRONMENT: true };
  const before = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const root = createRoot(document.querySelector("main")!);
  const fixed: ToolActivity = { id: "other", name: "search", state: "completed" };
  const rows = Array.from({ length: 21 }, (_, i) => ({ ...bar, date: "2026-01-" + String(i + 1).padStart(2, "0") }));
  const view = { range: "20", mode: "line" } as const;
  const update = (close: number, state: ToolActivity["state"]) => act(async () => {
    const card = { ...history, rows: [...rows.slice(0, -1), { ...rows.at(-1)!, close }] };
    const next = { id: "bars", name: "fetch_bars", state };
    root.render(<>
      <ToolHistory state="running" activity={[fixed, next]} />
      <ResearchCard card={card} view={view} changeView={() => {}} />
    </>);
  });
  try {
    await update(100, "running");
    const disclosure = document.querySelector(".tool-record-details")!;
    disclosure.setAttribute("open", "");
    const price = () => document.querySelectorAll(".research-price-table tbody tr");
    expect(price().length).toBe(20);
    expect(price()[19]!.children[4]!.textContent).toBe("100");
    await update(123, "completed");
    expect(document.querySelector(".tool-record-details")).toBe(disclosure);
    expect(disclosure.hasAttribute("open")).toBe(true);
    expect(document.querySelectorAll('.tool-record[data-state="completed"]').length).toBe(2);
    expect(price().length).toBe(20);
    expect(price()[0]!.children[0]!.textContent).toBe("2026-01-02");
    expect(price()[19]!.children[4]!.textContent).toBe("123");
  } finally {
    await act(async () => root.unmount());
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("price SVG keeps single days, flat values and missing volume distinct from zero", () => {
  const plot = (rows: ResearchBar[]) => parseHTML(render(<ResearchCard card={{ ...history, rows }} changeView={() => {}} />)).document;
  const flat = plot([bar]);
  expect(flat.querySelector(".research-market-chart path")?.getAttribute("d")).toBe("M0.5,50h0");
  expect(flat.querySelector(".research-market-volume")).toBeNull();
  const tight = plot([33075.01, 33075.02].map((close, i) =>
    ({ ...bar, date: "2026-01-0" + (i + 1), close, high: close })));
  const labels = Array.from(tight.querySelectorAll(".research-market-chart text")).map(tick => tick.textContent);
  expect(labels).toContain("33,075.01");
  expect(labels).toContain("33,075.02");
  const zero = plot([{ ...bar, volume: 0 }]);
  expect(zero.querySelector(".research-market-volume rect")?.getAttribute("height")).toBe("0");
  const mixed = plot([{ ...bar, volume: 0 }, { ...bar, date: "2026-01-02" }, { ...bar, date: "2026-01-03", volume: 12 }]);
  const bars = Array.from(mixed.querySelectorAll(".research-market-volume rect"));
  expect(bars.map(node => node.getAttribute("height"))).toEqual(["0", "100"]);
  expect(bars.map(node => Number(node.getAttribute("x")) + Number(node.getAttribute("width")) / 2)).toEqual([.5, 2.5]);
});

test("candle wicks use the full high and low range and flat bodies remain visible", () => {
  const rows = [bar, { ...bar, date: "2026-01-02", close: 200 }, { ...bar, date: "2026-01-03", close: 50 }];
  const html = render(<ResearchCard card={{ ...history, rows }} view={{ range: "all", mode: "candle" }} changeView={() => {}} />);
  const candles = Array.from(parseHTML(html).document.querySelectorAll(".research-market-chart svg g[color]"));
  expect(candles.map(c => c.getAttribute("color"))).toEqual(["var(--red)", "var(--red)", "var(--green)"]);
  const wick = candles[0]!.querySelector("line")!;
  expect([wick.getAttribute("y1"), wick.getAttribute("y2")]).toEqual(["0", "100"]);
  expect(Number(candles[0]!.querySelector("rect")!.getAttribute("height"))).toBeGreaterThan(0);
  expect(candles[1]!.querySelector("rect")!.getAttribute("height")).toBe("5");
  expect(html).not.toMatch(/NaN|Infinity|<canvas/);
});
