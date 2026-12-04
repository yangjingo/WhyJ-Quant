// Opt-in browser acceptance. The production renderer connects to an isolated, scripted Host.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_SETTINGS } from "../../../src/types/config.ts";
import { archiveTradingDateObservations, saveBars, saveSettings } from "../../../src/storage/index.ts";
import { toTradingDateBarObservations } from "../../../src/source/index.ts";
import { createDefaultSessionDependencies } from "../../../src/runtime/session-dependencies.ts";
import { createWorkbenchService } from "../../../src/app/workbench/service.ts";
import { startWorkbenchServer } from "../../../src/app/workbench/server.ts";
import type { OverviewQuoteFetcher } from "../../../src/runtime/workspace/overview-data.ts";

const root = mkdtempSync(join(tmpdir(), "whyj-session-canvas-"));
process.env.OHQUANT_DIR = root;
process.env.OHQUANT_SKILLS_DIR = join(root, "skills");
process.env.WHYJ_RESOURCE_LEASE_ROOT = join(root, "leases");
process.env.PI_CODING_AGENT_DIR = join(root, "pi");
process.env.NO_PROXY = "127.0.0.1,localhost";
const symbol = "600519.SH";
const source = "akshare";
const sessionShowcase = process.argv.includes("--session-showcase");
const observations = process.argv.includes("--observations");
const tspDaily = process.argv.includes("--tsp-daily");
const rows = Array.from({ length: 140 }, (_, index) => new Date(Date.UTC(2026, 5, 1 + index)))
  .filter(date => date.getUTCDay() > 0 && date.getUTCDay() < 6).slice(0, 90).map((date, index) => {
    const open = 1400 + index * 0.78 + Math.sin(index / 4) * 13;
    const value = open + Math.sin(index / 2) * 9;
    const close = observations ? Math.round(value * 100) / 100 : value;
    return { date: date.toISOString().slice(0, 10), open, close, low: Math.min(open, close) - 6, high: Math.max(open, close) + 6,
      volume: observations && index === 33 ? 0 : 34000 + (index % 13) * 2900, amount: null };
  });
const start = rows[0]!.date, end = rows.at(-1)!.date;
const dataset = await saveBars(symbol, source, rows, start, end, undefined, undefined, "unadjusted");
if (!dataset) throw new Error("Could not prepare the local dataset fixture");

const indicatorArchive = (bars: typeof rows) => archiveTradingDateObservations(toTradingDateBarObservations({
  timeMode: "trading-date", symbol, market: "A", assetType: "stock", calendarTimeZone: "Asia/Shanghai",
  requested: { startDate: bars[0]!.date, endDate: bars.at(-1)!.date }, interval: "1d", adjustment: "none",
  source: "tushare", endpoint: "daily", observedAt: new Date().toISOString(), coverage: "unknown",
  volumeUnit: "hand", amountUnit: "CNY-thousand",
  data: bars.map(({ date, ...bar }) => ({ ...bar, tradeDate: date, sourceTimestamp: null })),
}));
const dailyRef = tspDaily ? await indicatorArchive(rows) : undefined;
const shortDailyRef = tspDaily ? await indicatorArchive(rows.slice(0, 1)) : undefined;

let runNumber = 0;
const observationWindows = [[0, 11], [11, 22], [22, 34]] as const;
const model = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 60, async fetch(request) {
  const payload = await request.json() as { model: string; messages: { role: string; content: unknown }[] };
  const userIndex = payload.messages.findLastIndex(message => message.role === "user");
  const user = JSON.stringify(payload.messages[userIndex]?.content);
  const completedTools = payload.messages.slice(userIndex + 1).filter(message => message.role === "tool").length;
  const requested = user.includes("UNAVAILABLE") ? "000001.SZ" : symbol;
  const id = "canvas-preview-" + (++runNumber);
  const encode = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      const push = (delta: unknown, finishReason: string | null = null) => controller.enqueue(encode.encode(
        `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: payload.model, choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`));
      const finish = (reason: string) => { push({}, reason); controller.enqueue(encode.encode("data: [DONE]\n\n")); controller.close(); };
      if (tspDaily && /\bTSP\b/i.test(user)) {
        const chinese = /\p{Script=Han}/u.test(user);
        const ref = /\bSHORT\b/i.test(user) ? shortDailyRef : dailyRef;
        if (!completedTools) {
          push({ role: "assistant", content: chinese ? "正在读取固定的日线样本归档，计算 37 项 TSP 指标。" : "Reading a fixed daily-bar sample and calculating 37 TSP indicators." });
          timer = setTimeout(() => {
            push({ tool_calls: [{ index: 0, id: id + "-tsp", type: "function", function: {
              name: "replay_tsp_daily_indicators",
              arguments: JSON.stringify({ archive_revision: /\bUNAVAILABLE\b/i.test(user) ? "a".repeat(64) : ref!.revision }),
            } }] });
            finish("tool_calls");
          }, 1600);
        } else {
          push({ role: "assistant", content: chinese ? "工具结果已返回。展开 Canvas 可查看指标口径。" : "The archive replay has returned. Open Canvas to explore each indicator." });
          timer = setTimeout(() => {
            push({ content: chinese ? "\n\n这是本地交互预览，行情来自合成样本。" : "\n\nThis preview uses synthetic daily bars." });
            finish("stop");
          }, 6800);
        }
        return;
      }
      if (observations) {
        const fullHistory = user.includes("Compare date ranges");
        const window = (fullHistory ? [[0, rows.length - 1]] : observationWindows)[completedTools];
        if (!window) {
          push({ role: "assistant", content: fullHistory ? "Compare the selected dates in the chart and table." : "已读取 35 条日线观察。采集规则与各条观察由工作台呈现。样本使用本地合成档案。" });
          timer = setTimeout(() => finish("stop"), 2500);
          return;
        }
        push({ role: "assistant", content: completedTools === 0 ? "正在按交易日分批读取日线档案。\n" : "继续读取下一批日线。\n" });
        timer = setTimeout(() => {
          const args = { symbol, market: "A", source, start: rows[window[0]]!.date, end: rows[window[1]]!.date, observed_before: new Date().toISOString() };
          push({ tool_calls: [{ index: 0, id, type: "function", function: { name: "fetch_bars", arguments: JSON.stringify(args) } }] });
          finish("tool_calls");
        }, 2000);
        return;
      }
      if (sessionShowcase && requested === symbol) {
        const steps = [
          { name: "fetch_snapshot", args: { symbol, market: "A" }, text: "I’ll start with the most recent close in the local sample." },
          { name: "fetch_bars", args: { symbol, market: "A", source, start, end, observed_before: new Date().toISOString() },
            text: "I’ll pull the daily history to compare the trend, trading ranges, and volume." },
          { name: "research_news", args: { symbol, market: "A", start, end, read_articles: 0 },
            text: "I’ll check the sample announcements alongside the price series." },
        ];
        const step = steps[completedTools];
        if (step) {
          if (completedTools === 0) push({ role: "assistant", reasoning_content: "Identify the latest close, then check daily price and volume together." });
          timer = setTimeout(() => {
            push({ role: "assistant", content: step.text });
            timer = setTimeout(() => {
              push({ tool_calls: [{ index: 0, id: id + "-0", type: "function", function: { name: step.name, arguments: JSON.stringify(step.args) } }] });
              finish("tool_calls");
            }, 1600);
          }, 1300);
          return;
        }
        const analysis = [
          "### What the sample shows\n\nThe price chart and volume bars cover the same trading dates from the local archive.",
          "\n\nSwitch to **Candlestick** to see the daily open, high, low, and close. The expanded view can show the same data as a table.",
          "\n\nUse **Daily observations** to check close and volume against the source and adjustment basis.",
          "\n\nThe headline is a separate sample record. Prices, volume, and headlines in this preview are synthetic.",
        ];
        const sendPart = (index: number) => {
          push({ role: "assistant", content: analysis[index] });
          if (index + 1 < analysis.length) timer = setTimeout(() => sendPart(index + 1), 2300);
          else finish("stop");
        };
        sendPart(0);
        return;
      }
      if (completedTools > 0) {
        push({ role: "assistant", content: "受控验收：正在组织分析。你可以在回复结束前操作 Session 图表或在 Canvas 检查同一份数据。" });
        timer = setTimeout(() => { push({ content: "\n\n行情和新闻为合成数据。回到会话可以继续检查已保存的卡片。" }); finish("stop"); }, 18_000);
        return;
      }
      push({ role: "assistant", content: "受控验收：先加载最近交易日与历史行情，再收集标的新闻。\n\n" });
      const calls = [
        { name: "fetch_bars", args: { symbol: requested, market: "A", source, start, end, observed_before: new Date().toISOString() } },
        { name: "fetch_snapshot", args: { symbol: requested, market: "A" } },
        { name: "research_news", args: { symbol: requested, market: "A", start, end, read_articles: 0 } },
      ].filter(call => requested === symbol || call.name !== "fetch_bars");
      calls.forEach(({ name, args }, index) => push({ tool_calls: [{ index, id: id + "-" + index, type: "function", function: { name, arguments: JSON.stringify(args) } }] }));
      finish("tool_calls");
    },
    cancel() { clearTimeout(timer); },
  }), { headers: { "Content-Type": "text/event-stream" } });
} });

const settings = structuredClone(DEFAULT_SETTINGS);
settings.provider = "custom";
settings.model = "session-canvas-fixture";
settings.thinkingLevel = "off";
settings.providers = { custom: { api: "openai-completions", baseUrl: model.url.origin + "/v1", apiKey: "fixture-dummy-key" } };
saveSettings(settings);
const result = (text: string, details: unknown) => ({ content: [{ type: "text" as const, text }], details });
const fixtureQuotes: OverviewQuoteFetcher = async entries => entries.map((entry, index) => ({
  ...entry, price: 100 + index, pct: index % 2 ? -1.1 : 1.1, observation: { symbol: entry.code, source, sourceLabel: "Synthetic acceptance data",
    asOfDate: end, basis: "daily", fetchedAt: new Date().toISOString(), state: "available", fallback: false },
}));
const service = createWorkbenchService({
  cwd: root,
  overview: { loadPortfolio: () => ({ symbols: [{ code: symbol, name: "贵州茅台" }] }), quoteFetcher: fixtureQuotes, holdingFetcher: fixtureQuotes },
  dependencies: () => {
    const deps = createDefaultSessionDependencies({ cwd: root });
    return { ...deps, tools: deps.tools.map(tool => {
      if (tool.name === "fetch_snapshot") return { ...tool, async execute(_id: string, input: unknown) {
        const args = input as { symbol: string };
        return result("受控日行情摘要", { symbol: args.symbol, ...(args.symbol === symbol ? {
          dataset, snapshot: { ...rows.at(-1), source, origin: "cache" },
        } : {}) });
      } };
      if (tool.name === "research_news") return { ...tool, async execute(_id: string, input: unknown, signal?: AbortSignal) {
        const args = input as { symbol: string };
        await Bun.sleep(2500);
        signal?.throwIfAborted();
        const publishedAt = end + "T07:00:00Z";
        const available = args.symbol === symbol;
        return result("受控新闻列表", { symbol: args.symbol, news: { status: available ? "available" : "empty", articles: available ? [
          { title: "受控样例 · 标的公告索引", publishedAt, origins: [{ publisher: "WhyJ fixture", url: "https://example.com/fixture-announcement" }] },
          { title: "受控样例 · 行业观察", publishedAt, origins: [{ publisher: "WhyJ fixture", url: "https://example.com/fixture-sector" }] },
        ] : [] } });
      } };
      return tool;
    }) };
  },
});
const port = Number(process.env.WHYJ_SESSION_CANVAS_PORT ?? 0);
const assets = process.env.WHYJ_REVIEW_WEB_ROOT;
const host = startWorkbenchServer({ port, service, ...(assets ? { assetsRoot: resolve(assets) } : {}) });
await host.ready;
console.log(JSON.stringify({ origin: host.server.url.origin, workspaceRoot: root, fixture: "synthetic market inputs through the local Host" }));
const stop = () => void host.close().finally(() => {
  model.stop(true);
  rmSync(root, { recursive: true, force: true });
  process.exit(0);
});
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
