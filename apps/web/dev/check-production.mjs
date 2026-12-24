import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");
const scripts = readdirSync(dist, { recursive: true }).filter(file => /\.[cm]?js$/.test(file));
if (!scripts.some(file => file.startsWith("assets") && file.endsWith(".js") && !file.endsWith("report-shell.js"))) throw new Error("Production build is missing");
if (/"(?:echarts|zrender)"/.test(readFileSync(join(root, "bun.lock"), "utf8"))) throw new Error("Unexpected chart dependency");
for (const script of scripts) {
  const source = readFileSync(join(dist, script), "utf8");
  for (const marker of ["demo-run-", "demo-workspace", "quant-web.demo-preferences", "ws-sample-300308"]) {
    if (source.includes(marker)) throw new Error("Development fixture leaked into " + script + ": " + marker);
  }
  // Archived reports call window.echarts in the sandbox. No library code should ship with it.
  if (/echarts|zrender/i.test(script) || /_echarts_instance_|zrender|echarts\.min\.js/i.test(source))
    throw new Error("Unexpected chart runtime in " + script);
}
console.log("Production bundle excludes development fixtures and ECharts runtimes.");
