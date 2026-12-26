// Explicit CI fixture: actual Host/Pi/core/calculator, isolated storage, local dummy provider.
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { DEFAULT_SETTINGS } from "../../../src/types/config.ts";
import { resolveSettingsPath, saveSettings, savePanelPortfolio, loadPanelPortfolio } from "../../../src/storage/index.ts";
import { createDefaultSessionDependencies } from "../../../src/runtime/session-dependencies.ts";
import { createWorkbenchService } from "../../../src/app/workbench/service.ts";
import { startWorkbenchServer } from "../../../src/app/workbench/server.ts";
import { requestSessionTitle } from "../../../src/runtime/models/session-title.ts";

const requestedRoot = process.env.WHYJ_REVIEW_HOST_ROOT;
const root = requestedRoot ? resolve(requestedRoot) : mkdtempSync(join(tmpdir(), "whyj-review-host-"));
if (requestedRoot) {
  if (!root.startsWith(resolve(tmpdir()) + sep)) throw new Error("Fixture root must be within the system temporary directory");
  mkdirSync(root, { recursive: true });
}
process.env.OHQUANT_DIR = root; process.env.NO_PROXY = "127.0.0.1,localhost";
const keepSettings = process.env.WHYJ_REVIEW_KEEP_SETTINGS === "1";
if (requestedRoot && existsSync(resolveSettingsPath()) && !keepSettings) throw new Error("Fixture refuses to overwrite existing settings");
const sessionTranscript = process.argv.includes("--session-transcript");
const sessionMetadata = process.argv.includes("--session-metadata");
const watchlists = sessionMetadata && !requestedRoot;
const quotesReady = Promise.withResolvers<void>();
if (watchlists) savePanelPortfolio({ updated: "", activeGroupId: "core", symbols: [], groups: [
  { id: "core", name: "Core", symbolCodes: [] }, { id: "funds", name: "Funds", symbolCodes: [] },
] });
let titleRequests = 0;
let stage = "idle", advance: (() => void) | undefined, requests = 0, probes = 0, fail = false, legacy = false, sequence = 0, marketRound = 0;
const legacyAnswer = "以下为合成展示，不是投资结论。\n\n\n观察摘要\n────────────────────────\n假设 A    2026-10-23    0.00 CNY    —\n假设 B    2026-10-22    80.00 USD   跨窗口，不能直接比较\n\n\n复核边界\n────────────────────────\n原始数据尚未独立复核，不代表实际行情。";
const provider = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 255, async fetch(request) {
  const url = new URL(request.url);
  if (watchlists && url.pathname === "/watchlists") {
    if (request.method === "POST") quotesReady.resolve();
    const data = loadPanelPortfolio();
    if (request.method === "PATCH") {
      data.groups.find(group => group.id === "funds")!.name = "New funds";
      savePanelPortfolio(data);
    }
    const { groups, activeGroupId } = data;
    return Response.json({ groups, activeGroupId, requests });
  }
  if (url.pathname === "/state") return Response.json({ stage, requests, probes, titleRequests, canAdvance: !!advance });
  if (url.pathname === "/market" && request.method === "POST") { marketRound++; return Response.json({ marketRound }); }
  if (url.pathname === "/advance" && request.method === "POST") {
    const next = advance;
    if (!next) return Response.json({ stage, requests, advanced: false }, { status: 409 });
    advance = undefined; next(); return Response.json({ stage, requests, advanced: true });
  }
  const payload = await request.json() as { model: string; messages: { role: string; content: unknown }[] };
  if (payload.messages.length === 1 && payload.messages[0]?.role === "user" && payload.messages[0]?.content === "Reply with only OK.") {
    probes++;
    const chunk = (delta: unknown, finish_reason: string | null) => `data: ${JSON.stringify({ id: "probe", object: "chat.completion.chunk", created: 0, model: payload.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    return new Response(chunk({ role: "assistant", content: "OK" }, null) + chunk({}, "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  }
  requests++;
  const index = payload.messages.findLastIndex(message => message.role === "user");
  const question = JSON.stringify(payload.messages[index]?.content);
  const naming = sessionMetadata && payload.messages.some(message => message.role === "system" && String(message.content).startsWith("Write a short, specific research session title"));
  if (naming) {
    titleRequests++;
    if (question.includes("Naming unavailable")) return new Response("Controlled title failure", { status: 503 });
  }
  const returning = payload.messages.slice(index + 1).some(message => message.role === "tool");
  if (!returning) { fail = JSON.stringify(payload.messages[index]?.content).includes("FAIL"); legacy = JSON.stringify(payload.messages[index]?.content).includes("LEGACY"); }
  const callId = "review-call-" + (++sequence), encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval>;
  let transcriptTimer: ReturnType<typeof setTimeout> | undefined;
  const chunk = (delta: unknown, finish_reason: string | null = null) => encoder.encode("data: " + JSON.stringify({ id: "controlled-review", object: "chat.completion.chunk", created: 0, model: payload.model, choices: [{ index: 0, delta, finish_reason }] }) + "\n\n");
  return new Response(new ReadableStream<Uint8Array>({ start(controller) {
    const send = (delta: unknown) => controller.enqueue(chunk(delta));
    const end = (reason: string) => { clearInterval(heartbeat); controller.enqueue(chunk({}, reason)); controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close(); };
    heartbeat = setInterval(() => { try { controller.enqueue(encoder.encode(": fixture keepalive\n\n")); } catch { clearInterval(heartbeat); } }, 5000);
    if (sessionMetadata) {
      const stock = question.includes("600519");
      const fund = question.includes("022364");
      if (naming || returning || (!stock && !fund)) {
        const title = stock && fund ? "Compare stock and fund" : stock ? "Moutai valuation and ranges" : fund ? "Fund allocation and risk" : "Unconfirmed research topic";
        send({ role: "assistant", content: naming ? title : "The controlled research response is saved." });
        end("stop");
        return;
      }
      const tools = [
        ...(stock ? [{ name: "search_symbols", arguments: JSON.stringify({ keyword: "600519.SH" }) }] : []),
        ...(fund ? [{ name: "akshare_fund_profile", arguments: JSON.stringify({ symbol: "022364" }) }] : []),
      ];
      send({ role: "assistant", tool_calls: tools.map((tool, index) => ({ index, id: callId + "-" + index, type: "function", function: tool })) });
      end("tool_calls");
      return;
    }
    if (sessionTranscript && !returning) {
      const manual = JSON.stringify(payload.messages[index]?.content).includes("SESSION-FOLLOW");
      const rows = (from: number, count: number) => Array.from({ length: count }, (_, offset) =>
        "观察 " + (from + offset) + " · 对齐一段合成行情，记录日期、收盘价与成交量。").join("\n\n");
      const parts = [
        "## 流式研究 · 合成样本\n\n" + rows(1, 18),
        "\n\n### 收盘价轨迹\n\n" + rows(19, 8),
        "\n\n### 成交量与缺失值\n\n" + rows(27, 8),
        "\n\n### 样本比较\n\n| 对象 | 日期 | 收盘价 | 成交量 | 来源 | 复权 |\n| --- | --- | --- | --- | --- | --- |\n| 示例标的 | 2026-10-23 | 12.00 | 100 | 合成 | 未复权 |\n\n" + rows(35, 5),
        "\n\n### 研究结束\n\n最后一行 · 合成数据仅供会话体验。",
      ];
      const step = (position: number) => {
        stage = "session-" + (position + 1);
        send(position === 0 ? { role: "assistant", content: parts[position] } : { content: parts[position] });
        if (position === parts.length - 1) { end("stop"); return; }
        if (manual) advance = () => step(position + 1);
        else transcriptTimer = setTimeout(() => step(position + 1), 1700);
      };
      step(0);
      return;
    }
    if (returning) {
      stage = "answering"; send({ role: "assistant", content: fail ? "受控验收：工具失败已保留。" : legacy ? legacyAnswer : "受控验收：计算工具已返回假设结果，非投资结论。\n\n| 对象 | 观察日期 | 观察值 | 币种 | 缺失字段 | 比较限制 |\n| --- | --- | --- | --- | --- | --- |\n| A | 2026-10-23 | 0.00 | CNY | — | 同一窗口 |\n| B | 2026-10-22 | 80.00 | USD | — | 跨窗口，不直接比较 |" });
      advance = () => { stage = "idle"; end("stop"); }; return;
    }
    stage = "waiting";
    advance = () => { stage = "thinking"; send({ role: "assistant", reasoning_content: "受控验收：核对用户给定的假设输入。" });
      advance = () => { stage = "preparing"; send({ tool_calls: [{ index: 0, id: callId, type: "function", function: { name: "calculate_position_scenarios", arguments: "{" } }] });
        advance = () => { stage = "dispatching"; const args = JSON.stringify({ shares: 100, costPerShare: 10, observedClose: 12, observationDate: "2026-10-23", currency: "CNY", changes: [-0.1, 0, 0.1] });
          send({ tool_calls: [{ index: 0, function: { arguments: args.slice(1) } }] }); end("tool_calls"); };
      };
    };
  }, cancel() { clearInterval(heartbeat); clearTimeout(transcriptTimer); if (callId === "review-call-" + sequence) { stage = "idle"; advance = undefined; } } }), { headers: { "Content-Type": "text/event-stream" } });
} });
const settings = structuredClone(DEFAULT_SETTINGS); settings.provider = "custom"; settings.model = "review-fixture"; settings.thinkingLevel = "off";
settings.providers = { custom: { api: "openai-completions", baseUrl: provider.url.origin + "/v1", apiKey: "review-fixture-dummy-not-a-secret" } }; if (!keepSettings) saveSettings(settings);
const service = createWorkbenchService({ cwd: root, sessionTitle: sessionMetadata ? requestSessionTitle : undefined, overview: {
  intervalMs: watchlists ? 0 : undefined,
  loadPortfolio: watchlists ? undefined : () => ({ symbols: [] }),
  holdingFetcher: async entries => {
    await quotesReady.promise;
    return entries.map(entry => ({ ...entry, price: 100, pct: entry.code.endsWith(".OF") ? -2 : 1,
      observation: { symbol: entry.code, source: "akshare", sourceLabel: "Synthetic review fixture", asOfDate: "2026-10-23",
        basis: "daily", fetchedAt: "2026-10-24T00:00:00Z", state: "available", fallback: false } }));
  },
  quoteFetcher: async entries => {
    const round = marketRound;
    if (round) await Bun.sleep(1500);
    return entries.map((entry, index) => ({ ...entry, price: round === 1 && index === 0 ? NaN : 100 + index, pct: index % 2 ? -1 : 1,
      observation: { symbol: entry.code, source: "akshare", sourceLabel: "Synthetic review fixture", asOfDate: "2026-10-23", asOfTime: "15:00:03", basis: "snapshot", fetchedAt: "2026-10-24T00:00:00Z", state: "available", fallback: false } }));
  },
}, dependencies: () => {
  const deps = createDefaultSessionDependencies({ cwd: root });
  const cleanup = deps.env.cleanup.bind(deps.env);
  const cleanupDelayMs = Number(process.env.WHYJ_REVIEW_CLEANUP_DELAY_MS ?? 0);
  deps.env.cleanup = async () => {
    if (Number.isFinite(cleanupDelayMs) && cleanupDelayMs > 0) await Bun.sleep(cleanupDelayMs);
    await cleanup();
  };
  return { ...deps, tools: deps.tools.map(tool => {
    if (sessionMetadata && tool.name === "search_symbols") return { ...tool, async execute() {
      return { content: [{ type: "text", text: "Synthetic stock symbol" }], details: { rows: [{ code: "600519.SH", name: "贵州茅台" }] } };
    } };
    if (sessionMetadata && tool.name === "akshare_fund_profile") return { ...tool, async execute() {
      return { content: [{ type: "text", text: "Synthetic fund profile" }], details: { fund: { code: "022364", name: "Sample Allocation Fund" } } };
    } };
    return tool.name !== "calculate_position_scenarios" ? tool : { ...tool, async execute(...args: Parameters<typeof tool.execute>) {
    stage = "executing"; const signal = args[2];
    const gateDelayMs = Number(process.env.WHYJ_REVIEW_TOOL_GATE_DELAY_MS ?? 0);
    if (Number.isFinite(gateDelayMs) && gateDelayMs > 0) await Bun.sleep(gateDelayMs);
    await new Promise<void>((done, reject) => {
      const cancel = () => { stage = "idle"; advance = undefined; reject(new Error("Controlled tool stopped")); };
      advance = () => { signal?.removeEventListener("abort", cancel); done(); };
      signal?.addEventListener("abort", cancel, { once: true }); if (signal?.aborted) cancel();
    });
    if (fail) throw new Error("Controlled tool failure");
    return tool.execute(...args);
    } };
  }) };
} });
const host = startWorkbenchServer({ port: 0, service, ...(process.env.WHYJ_REVIEW_WEB_ROOT ? { assetsRoot: resolve(process.env.WHYJ_REVIEW_WEB_ROOT) } : {}) });
await host.ready;
console.log(JSON.stringify({ origin: host.server.url.origin, control: provider.url.origin, workspaceRoot: root, fixture: "isolated controlled provider, not live model acceptance" }));
const stop = () => { void host.close().finally(() => {
  provider.stop(true);
  if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unexpected fixture directory");
  if (!requestedRoot) rmSync(root, { recursive: true, force: true }); process.exit(0);
}); };
process.once("SIGINT", stop); process.once("SIGTERM", stop);
