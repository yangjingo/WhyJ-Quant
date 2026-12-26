// Standalone production replay. Never import this module from the client or the Host.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { arch, cpus, platform, release } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";

const root = resolve(import.meta.dirname, "../../..");
const output = join(root, "output/session-stream");
const runtime = resolve(process.env.WHYJ_BROWSER_RUNTIME || root);
const browserRequire = createRequire(join(runtime, "package.json"));
const { chromium } = browserRequire("playwright");
const viewport = { width: 1440, height: 900 };
const cases = {
  short: { plain: true }, text: {}, long: { sections: 40 }, tools: { tools: 30 }, tsp: { indicators: 3 },
  h60: { charts: 1, bars: 60 }, h180: { charts: 3, bars: 60 }, h720: { charts: 6, bars: 120 },
  active: { charts: 1, bars: 120, current: true },
};
const audited = [
  "Workbench", "components/Research", "components/Markdown", "components/RunStatus", "components/Thinking",
  "components/ToolHistory", "components/ToolResult", "features/research-market/Cards",
  "features/research-market/DailyIndicators", "features/research-market/PriceChart",
];

const dailyModule = "src/features/research-market/daily-indicators.ts";

function describe(dir) {
  const web = join(dir, "apps/web");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const files = audited.map(name => "src/" + name + ".tsx");
  // Keep both the extracted definition table and the shared explanation in the original audit.
  for (const file of [dailyModule, "src/features/research-market/IndicatorNote.tsx"]) {
    if (existsSync(join(web, file))) files.push(file);
  }
  const sizes = files.map(file => {
    const lines = readFileSync(join(web, file), "utf8").split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    return { file, lines: lines.length, nonblank: lines.filter(line => line.trim()).length };
  });
  const versions = {};
  for (const lib of ["vite", "react", "react-dom", "@json-render/react", "react-markdown", "remark-gfm"]) {
    versions[lib] = JSON.parse(readFileSync(join(web, "node_modules", lib, "package.json"), "utf8")).version;
  }
  return { sha: git("rev-parse", "HEAD"), dirty: Boolean(git("status", "--porcelain")), versions, sizes,
    lines: sizes.reduce((s, f) => s + f.lines, 0), nonblank: sizes.reduce((s, f) => s + f.nonblank, 0) };
}

// The pre-TurnRow renderer maps JSX inline. Count those calls, not mutations to already-mounted DOM.
// Fail on changed anchors so a refactor cannot silently turn missing measurements into zeroes.
const probes = {
  "Research.tsx": [['key={turn.id}', 'key={(turn.state === "settled" && turn.id !== "u30" && window.calls.history++, turn.id)}']],
  "ToolHistory.tsx": [['key={item.id}', 'key={(window.calls.tools++, item.id)}']],
  "Thinking.tsx": [["const preview = thinkingSummary(", "window.calls.thinking++; const preview = thinkingSummary("]],
  "Markdown.tsx": [["const terminalLayout =", "window.calls.markdown++; const terminalLayout ="]],
  "Cards.tsx": [
    ["return <JSONUIProvider", "window.calls.specs++; return <JSONUIProvider"],
    ["return <tr data-observation-id", "window.calls.observations++; return <tr data-observation-id"],
    ["=> value === null", "=> (++window.calls.formats, value) === null"],
  ],
  "DailyIndicators.tsx": [["=> value === null", "=> (++window.calls.indicatorFormats, value) === null"]],
  "PriceChart.tsx": [
    ["chart = init(element)", "window.calls.inits++; chart = init(element)"],
    ["chart.setOption({", "window.calls.updates++; chart.setOption({"],
  ],
};

async function bundle(dir, trace) {
  const blocks = readFileSync(join(dir, "src/types/workbench.ts"), "utf8").includes("type ContentBlock =");
  const rows = readFileSync(join(dir, "apps/web/src/components/Research.tsx"), "utf8").includes("function TurnRow(");
  const counters = { ...probes };
  if (rows) counters["Research.tsx"] = [
    ["const elapsed = assistant &&", 'if (turn.state === "settled" && turn.id !== "u30") window.calls.history++; const elapsed = assistant &&'],
    ['if (block.type === "markdown") return', 'if (block.id !== "m0") window.calls.unchanged++; if (block.type === "markdown") return'],
  ];
  if (readFileSync(join(dir, "apps/web/src/components/ToolHistory.tsx"), "utf8").includes("return <li className=")) {
    counters["ToolHistory.tsx"] = [['return <li className="tool-record"', 'window.calls.tools++; return <li className="tool-record"']];
    counters["Cards.tsx"] = probes["Cards.tsx"].map(pair => pair[0].startsWith("return <tr")
      ? ["rows.map(row => <tr key={row.id}", "rows.map(row => <tr key={(window.calls.observations++, row.id)}"] : pair);
  }
  const historyGuard = rows ? "if (!items?.length)" : "if (!items.length)";
  counters["ToolHistory.tsx"] = [...counters["ToolHistory.tsx"], [historyGuard, "window.calls.toolLists++; " + historyGuard]];
  const web = join(dir, "apps/web");
  // Historical baselines keep the formatter in the component.
  if (existsSync(join(web, dailyModule))) {
    counters["daily-indicators.ts"] = counters["DailyIndicators.tsx"];
    delete counters["DailyIndicators.tsx"];
  }
  const pending = new Set(Object.keys(counters));
  if (readFileSync(join(web, "src/features/research-market/PriceChart.tsx"), "utf8").includes("<svg ")) {
    const format = probes["Cards.tsx"].find(([anchor]) => anchor === "=> value === null");
    counters["Cards.tsx"] = counters["Cards.tsx"].filter(pair => pair !== format);
    counters["PriceChart.tsx"] = [
      format, ["useState(-1)", "useState(() => { window.calls.inits++; return -1; })"],
      ["const n = rows.length", "window.calls.updates++; const n = rows.length"],
    ];
  }
  const result = await build({ root: web, logLevel: "error", build: { write: false }, plugins: [{
    name: "session-replay", enforce: "pre",
    transform(code, id) {
      if (id.endsWith("/src/main.tsx")) return `
        import { mountWorkbench } from "./mount";
        import { createDisconnectedClient } from "./client/disconnected";
        import { isWorkbenchSnapshot } from "../../../src/types/workbench";
        import { TSP_DAILY_INDICATOR_FIELDS } from "../../../src/types/tsp-daily-indicators";
        window.bench = { rows: ${rows}, blocks: ${blocks}, mountWorkbench, createDisconnectedClient, isWorkbenchSnapshot, TSP_DAILY_INDICATOR_FIELDS };
      `;
      const file = id.split("/").at(-1);
      if (!trace || !pending.has(file)) return;
      for (const [anchor, replacement] of counters[file]) {
        assert.equal(code.split(anchor).length, 2, "Review counter in " + file + " at " + anchor);
        code = code.replace(anchor, replacement);
      }
      pending.delete(file);
      return code;
    },
  }] });
  if (trace) assert.equal(pending.size, 0, "Unloaded probes: " + [...pending]);
  const assets = new Map(result.output.map(item => [item.fileName, item.code ?? item.source]));
  for (const name of ["geist-regular.ttf", "geist-mono.ttf", "logo-mark.svg", "lucide.svg", "app-icon.svg"]) {
    assets.set("assets/" + name, readFileSync(join(web, "public/assets", name)));
  }
  return async route => {
    const path = new URL(route.request().url()).pathname.slice(1) || "index.html";
    const type = { js: "text/javascript", html: "text/html", css: "text/css", ttf: "font/ttf", svg: "image/svg+xml" }[path.split(".").at(-1)];
    if (!assets.has(path)) return route.abort();
    await route.fulfill({ body: assets.get(path), contentType: type ?? "application/octet-stream" });
  };
}

// Runs in an isolated page. The browser receives the same self-contained snapshots as a live subscription.
function mount({ plain, sections = 1, charts = 0, bars, tools = 0, indicators = 0, current, trace }) {
  const { mountWorkbench, createDisconnectedClient, isWorkbenchSnapshot, TSP_DAILY_INDICATOR_FIELDS } = window.bench;
  const at = "2026-11-04T08:00:00Z", identity = { workspaceId: "testspace", sessionId: "fixture", runId: "run" };
  const market = { refreshedAt: at, quotes: [], source: { provider: null, updatedAt: null, available: 0, total: 0 } };
  const output = { conclusion: { statement: null, boundary: null, settled: false, confidence: null }, evidence: [], artifacts: [] };
  const paragraph = "### 研究摘要\n\n观察区间内，**成交量** 和价格变化需要分开核实。以下仅为虚构的测试数据。\n\n- 交易日与样本覆盖\n- 价格口径与来源\n\n| 指标 | 观察值 | 单位 |\n|---|---:|---|\n| 开盘 | 100 | 元 |\n| 成交 | 250 | 手 |\n\n";
  const rows = Array.from({ length: bars ?? 0 }, (_, j) => ({
    date: new Date(Date.UTC(2026, 0, 1 + j)).toISOString().slice(0, 10),
    open: 100, high: 104, low: 96, close: 100 + Math.sin(j), volume: 5000 + j,
  }));
  const tsp = { kind: "tsp-daily", symbol: "TEST", source: "fixture", adjustment: "none", volumeUnit: "hand",
    firstDate: "2026-01-01", date: "2026-04-30", barCount: 120, archiveRevision: "a".repeat(64),
    formulaVersion: 1, formulaRevision: "a".repeat(40),
    values: Object.fromEntries(TSP_DAILY_INDICATOR_FIELDS.map((field, i) => [field, i])) };
  // Only the test adapter encodes the same fixture for a pre-v3 baseline.
  const body = (text, activity) => window.bench.blocks ? { blocks: [
    ...(activity?.[0].marketCard ? [{ id: "g0", revision: 1, type: "genui", toolCallId: activity[0].id }] : []),
    { id: "m0", revision: 1, type: "markdown", text },
  ] } : { text };
  const turns = [];
  for (let i = 0; i <= 30; i++) {
    const live = i === 30, card = current ? live : i < charts;
    const activity = card || i < tools || i < indicators ? [{
      id: "act" + i, name: card ? "fetch_bars" : i < indicators ? "replay_tsp_daily_indicators" : "research",
      state: "completed", elapsedMs: 123,
      result: { text: "fixture record ".repeat(35), truncated: false, omittedBlocks: 0, capturedAt: at },
      marketCard: card ? { kind: "history", symbol: "TEST" + i, source: "fixture", origin: "cache", adjustment: "unadjusted", rows }
        : i < indicators ? tsp : undefined,
    }] : undefined;
    turns.push({ id: "u" + i, role: "user", at, state: "settled", ...body("研究样本 " + i) },
      { id: "a" + i, role: "assistant", at, state: live ? "running" : "settled", activity,
        ...body((live && plain ? "" : paragraph.repeat(live ? sections : 1)) + "最新进展 ", activity) });
  }
  if (trace && current && window.bench.rows) turns.at(-1).blocks.unshift({ id: "prefix", type: "markdown", text: "Leading text", revision: 1 });
  const snapshot = { identity, state: "running", revision: 1, turns, market, output };
  if (!isWorkbenchSnapshot(snapshot)) throw Error("Invalid fixture");
  const client = { ...createDisconnectedClient(), mode: "host", identity: async () => identity,
    workspaces: async () => [{ ...identity, name: "合成会话", code: "S", state: "running", revision: 1, runCount: 31 }],
    preferences: async () => ({ model: "test", portfolio: "", source: "none" }), market: async () => market,
    session: async () => structuredClone(snapshot), subscribe(listener) { window.bench.publish = listener; return () => {}; } };
  window.bench.snapshot = snapshot;
  window.calls = { history: 0, unchanged: 0, thinking: 0, toolLists: 0, tools: 0, markdown: 0, specs: 0, observations: 0, formats: 0, indicatorFormats: 0, inits: 0, updates: 0 };
  localStorage.setItem("whyj:client-settings:1", '{"language":"zh-CN"}');
  mountWorkbench(document.querySelector("#root"), client);
}

// Serialize and pace outside the timed region. Ignore unrelated mutations until the expected token is visible.
async function sample(count) {
  const { snapshot, publish, isWorkbenchSnapshot } = window.bench;
  const stream = document.querySelector("#stream");
  const reply = snapshot.turns.at(-1);
  const tail = reply.blocks?.at(-1) ?? reply;
  const samples = [];
  for (const key in window.calls) window.calls[key] = 0;
  for (let i = 0; i < count; i++) {
    const token = " 更新" + ++snapshot.revision;
    tail.text += token;
    if (reply.blocks) tail.revision++;
    const wire = JSON.stringify({ type: "snapshot", identity: snapshot.identity, snapshot });
    const { promise, resolve, reject } = Promise.withResolvers();
    const observer = new MutationObserver(() => {
      const answer = stream.querySelector(".turn:last-of-type .answer");
      if (!answer?.textContent.endsWith(token) || answer.querySelector(".plain-answer")) return;
      const dom = performance.now();
      if (!answer.offsetHeight || !stream.scrollHeight) return;
      resolve([dom, performance.now()]);
    });
    observer.observe(stream, { childList: true, subtree: true, characterData: true });
    const timeout = setTimeout(() => reject(Error("Missing visible revision " + snapshot.revision)), 5000);
    const start = performance.now();
    const event = JSON.parse(wire);
    if (!isWorkbenchSnapshot(event.snapshot)) throw Error("Invalid snapshot");
    const parsed = performance.now();
    publish(event);
    const [dom, end] = await promise;
    observer.disconnect();
    clearTimeout(timeout);
    samples.push([end - start, parsed - start, dom - parsed, end - dom]);
    await new Promise(done => setTimeout(done, Math.max(0, 50 - (performance.now() - start))));
  }
  return { samples, calls: window.calls, characters: tail.text.length };
}

// Pre-serialize each full frame. Its arrival never depends on React committing the previous one.
async function burst() {
  const { snapshot, publish, isWorkbenchSnapshot } = window.bench;
  const tail = snapshot.turns.at(-1).blocks.at(-1);
  const frames = Array.from({ length: 200 }, (_, i) => {
    tail.text += " 更新" + (i + 1);
    tail.revision++;
    snapshot.revision++;
    return JSON.stringify({ type: "snapshot", identity: snapshot.identity, snapshot });
  });
  const stream = document.querySelector("#stream");
  const seen = new Set(), arrivals = [];
  const { promise, resolve, reject } = Promise.withResolvers();
  const observer = new MutationObserver(() => {
    const answer = stream.querySelector(".turn:last-of-type .markdown-body:last-child");
    const index = Number(answer?.textContent.match(/更新(\d+)$/)?.[1]);
    if (!index || !answer.offsetHeight || !stream.scrollHeight) return;
    seen.add(index);
    if (index === frames.length && answer.textContent.endsWith(tail.text.slice(tail.text.indexOf("最新进展")))) resolve(performance.now());
  });
  observer.observe(stream, { childList: true, subtree: true, characterData: true });
  const timeout = setTimeout(() => reject(Error("Missing final burst revision")), 16000);
  const start = performance.now();
  frames.forEach((wire, index) => setTimeout(() => {
    arrivals.push(performance.now() - start);
    const event = JSON.parse(wire);
    if (!isWorkbenchSnapshot(event.snapshot)) return reject(Error("Invalid burst frame"));
    publish(event);
  }, 50 * index));
  try {
    const end = await promise;
    return { arrivals, missed: frames.map((_, i) => i + 1).filter(i => !seen.has(i)), pending: frames.length - arrivals.length,
      finalMs: end - start - arrivals.at(-1), scheduleLagMs: arrivals.at(-1) - (frames.length - 1) * 50 };
  } finally {
    observer.disconnect();
    clearTimeout(timeout);
  }
}

function acceptance({ builds, backlog }) {
  const checks = { lines: builds.candidate.lines < 1240 };
  for (const [name, { p95, calls }] of Object.entries(builds.candidate.results)) {
    const base = builds.base?.results[name].p95;
    if (base !== undefined) checks[name] = ["h180", "h720", "long"].includes(name) ? 3 * p95 <= base : p95 <= 1.1 * base;
    checks[name + "Stable"] = Object.entries(calls).every(([key, value]) => key === "markdown" ? value === 5 : value === 0);
  }
  checks.cap = builds.candidate.results.h720.p95 <= 50;
  checks.backlog = backlog.missed.length === 0 && backlog.pending === 0 && backlog.finalMs <= 100 && backlog.arrivals.length === 200;
  return checks;
}

async function replay(browser, serve, config, trace, backlog = false) {
  const page = await browser.newPage({ viewport, locale: "zh-CN" });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    await page.route("**/*", serve);
    await page.goto("http://localhost/");
    await page.evaluate(mount, { ...config, trace });
    await page.waitForFunction(({ charts = 0, bars = 0, tools = 0, indicators = 0, plain, sections = 1 }) => {
      const n = selector => document.querySelectorAll("#stream " + selector).length;
      return n(".turn") === 62 && n(".markdown-body h3") === 30 + (plain ? 0 : sections)
        && n(".markdown-body p") >= 31 && !n(".plain-answer") && n(".tool-record") === tools + indicators + charts
        && n(".tsp-daily-cards") === indicators && n("[data-observation-id]") === charts * bars
        && n(".research-market-chart:not([hidden])") === charts && n(".research-market-volume:not([hidden])") === charts;
    }, config, { timeout: 10000 });
    await page.evaluate(async () => { await document.fonts.ready; });
    if (trace && config.charts) {
      const { inits, updates } = await page.evaluate(() => window.calls);
      assert.ok(inits >= config.charts * 2 && updates >= inits, "Missing price or volume probes");
    }
    await page.evaluate(sample, 10);
    if (backlog) {
      const result = await page.evaluate(burst);
      assert.deepEqual(errors, []);
      return result;
    }
    const result = await page.evaluate(sample, trace ? 5 : 32);
    if (trace && config.current && await page.evaluate(() => window.bench.rows)) {
      const check = await page.evaluate(async () => {
        const { snapshot, publish, isWorkbenchSnapshot } = window.bench;
        const answer = document.querySelector("#stream .turn:last-of-type .answer");
        const [a, b, c] = answer.children;
        const turn = snapshot.turns.at(-1);
        const text = c.textContent;
        const unchanged = window.calls.unchanged;
        const markdown = window.calls.markdown;
        turn.activity[0].marketCard.symbol = "CORRECTED";
        turn.blocks[1].revision++;
        snapshot.revision++;
        if (!isWorkbenchSnapshot(snapshot)) throw Error("Invalid correction");
        publish(structuredClone({ type: "snapshot", identity: snapshot.identity, snapshot }));
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return [a === answer.firstElementChild, b === answer.children[1], c === answer.lastElementChild,
          a.textContent === "Leading text", b.textContent.includes("CORRECTED"), c.textContent === text,
          window.calls.unchanged - unchanged, window.calls.markdown - markdown];
      });
      assert.deepEqual(check, [true, true, true, true, true, true, 1, 0]);
    }
    assert.deepEqual(errors, []);
    if (!trace && config.sections === 40) assert.equal(result.characters, 5807);
    return trace ? result.calls : result.samples;
  } finally {
    await page.close();
  }
}

const targets = { candidate: root };
if (process.env.WHYJ_REVIEW_BASE_ROOT) targets.base = resolve(process.env.WHYJ_REVIEW_BASE_ROOT);
const report = { node: process.version, playwright: browserRequire("playwright/package.json").version, os: [platform(), release(), arch()], cpu: cpus()[0]?.model,
  viewport, cases, columns: ["totalMs", "parseAndValidateMs", "storeToDomMs", "layoutMs"], traceUpdates: 5, builds: {} };
const bundles = {}, traces = {};
mkdirSync(output, { recursive: true });
for (const [label, dir] of Object.entries(targets)) {
  report.builds[label] = { ...describe(dir), results: {} };
  bundles[label] = await bundle(dir, false);
  traces[label] = await bundle(dir, true);
}
const browser = await chromium.launch({ executablePath: process.env.WHYJ_CHROMIUM || undefined,
  args: ["--disable-gpu", "--disable-background-timer-throttling"] });
try {
  report.browser = browser.version();
  for (let round = 0; round < 3; round++) {
    const order = Object.keys(targets);
    if (round % 2 === 0) order.reverse();
    for (const [name, config] of Object.entries(cases)) {
      for (const label of order) {
        const result = report.builds[label].results[name] ??= { rounds: [] };
        result.rounds.push(await replay(browser, bundles[label], config, false));
        const times = result.rounds.flat().map(sample => sample[0]).sort((a, b) => a - b);
        result.p95 = times[Math.ceil(times.length * 0.95) - 1];
        console.log(label, name, times.length, "samples, P95", result.p95.toFixed(2), "ms");
      }
    }
  }
  for (const [label, traced] of Object.entries(traces)) {
    for (const [name, config] of Object.entries(cases)) {
      report.builds[label].results[name].calls = await replay(browser, traced, config, true);
    }
  }
  report.backlog = await replay(browser, bundles.candidate, { ...cases.long, ...cases.active }, false, true);
  report.checks = acceptance(report);
  const failed = Object.keys(report.checks).filter(key => !report.checks[key]);
  console.log("Final burst", report.backlog.finalMs, "ms, missed", report.backlog.missed.length, "pending", report.backlog.pending);
  writeFileSync(join(output, "samples.json"), JSON.stringify(report) + "\n");
  assert.deepEqual(failed, [], "Review failed gates: " + failed.join(", "));
} finally {
  await browser.close();
}
