// Exercise relative-return through the CLI staged for Desktop with offline evidence.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { archiveBenchmarkIndexObservations } from "../../src/storage/index.ts";

const home = mkdtempSync(join(tmpdir(), "whyj-quant-desktop-"));
process.env.OHQUANT_DIR = home;
try {
  const dates = ["2025-02-05", "2025-02-06"];
  const range = { start: dates[0], end: dates[1] };
  const ref = await archiveBenchmarkIndexObservations({
    source: "tushare", endpoint: "index_daily", market: "A", symbol: "000001.SH", observedAt: "2025-02-08T00:00:00Z",
    requested: range, coverage: "unknown", priceUnit: "index-points", returnUnit: "percentage-points",
    rows: dates.map((tradeDate, i) => ({ tradeDate, closePoints: 3000 + 300 * i,
      changePoints: null, previousClosePoints: null, returnPct: null })),
  });
  const manifest = join(home, "backtest.json");
  writeFileSync(manifest, JSON.stringify({
    schemaVersion: 1, includeMonteCarlo: false, initialCapital: 100, trades: [],
    equityCurve: dates.map((date, i) => ({ date, equity: 100 + 20 * i, exposureFraction: i / 2 })),
    benchmark: { ...range, benchmarkRevisions: [ref.revision] },
  }));
  const output = execFileSync(resolve("apps/desktop/runtime/whyj.exe"),
    ["--json", "observation", "replay-backtest-portfolio", "--manifest", manifest],
    { cwd: home, env: { ...process.env, OHQUANT_DIR: home }, windowsHide: true, timeout: 30000, encoding: "utf8" });
  const { ok, data } = JSON.parse(output);
  assert.equal(ok, true);
  assert.equal(data.benchmark.metrics.strategy.totalReturn, 0.2);
  assert.ok(Math.abs(data.benchmark.metrics.excessReturn - 0.1) < 1e-12);
} finally {
  rmSync(home, { recursive: true, force: true });
}
