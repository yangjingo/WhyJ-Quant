import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function eligible(plan, sha) {
  const module = ["web", "quant", "npm"].some(k => plan[k] === "true");
  return plan.version === "1" && plan.tested_sha === sha && /^[0-9a-f]{40}$/.test(sha)
    && plan.mode === "fast"
    && ["web", "docs", "site", "quant", "npm"].every(k => ["true", "false"].includes(plan[k]))
    && (module ? plan.level === "L1" : plan.level === "L0" && (plan.docs === "true" || plan.site === "true"));
}

// Keep the fast lane alongside the reference until the operator opts in.
export function lanes(plan, sha, enabled) {
  const full = ["linux", "win1", "win2", "win3"];
  const valid = eligible(plan, sha);
  const names = valid ? (enabled ? ["fast"] : ["fast", ...full]) : full;
  return names.map(lane => ({ lane, os: lane.startsWith("win") ? "windows-latest" : "ubuntu-latest" }));
}

const run = name => ["run", name];
const test = (...paths) => ["test", ...paths];
export function commands(lane, plan) {
  if (lane === "linux") return [run("check:release")];
  if (lane === "fast") {
    const steps = [run("check:quality")];
    if (plan.quant === "true" || plan.web === "true") {
      steps.push(run("typecheck"), run("check:architecture"), run("test:fence"));
    }
    if (plan.quant === "true") {
      const callers = (dir, pattern) => {
        const files = readdirSync(dir).filter(f => pattern.test(f)).map(f => "./" + dir + "/" + f);
        if (!files.length) throw Error("Missing quant regression suite in " + dir);
        return files;
      };
      steps.push(test("./src/quant", ...callers("src/runtime/test", /^portfolio-relative.*\.test\.ts$/),
        ...callers("src/runtime/test", /^tsp-.*\.test\.ts$/),
        ...callers("apps/cli/test", /^observation-backtest.*\.test\.ts$/)));
    }
    if (plan.docs === "true") steps.push(run("docs:build"), run("check:docs"), test("./src/source/tests/public-inventory.test.ts"));
    if (plan.npm === "true") steps.push(test("./src/cli/test/registry.test.ts"));
    if (plan.web === "true" || plan.npm === "true") steps.push(run("build"));
    if (plan.web === "true") steps.push(run("cli:smoke"), run("web:check"));
    return steps;
  }
  if (!/^win[123]$/.test(lane)) throw Error("Unexpected CI lane");
  const shard = test("--shard=" + lane.at(-1) + "/3", "./src", "./apps/tui", "./apps/cli", "./tests");
  if (lane !== "win3") return [shard];
  // Keep the non-root parts of the release gate on one Windows runner.
  const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;
  if (!scripts["check:release"].split(" && ").includes("npm test") ||
      scripts.test !== "npm run test:fence && bun test ./src ./apps/tui ./apps/cli ./tests && npm run test:desktop") {
    throw Error("Update the Windows shard contract for the new test script");
  }
  return scripts["check:release"].split(" && ").flatMap(step => {
    if (step === "npm test") return [run("test:fence"), shard, run("test:desktop")];
    if (!/^npm run [\w:-]+$/.test(step)) throw Error("Unrecognized release step: " + step);
    return [run(step.slice(8))];
  });
}

export function execute(steps, spawn = spawnSync) {
  for (const args of steps) {
    console.log("bun", ...args);
    const result = spawn("bun", args, { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { PLAN, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, GITHUB_SHA, ENABLED, GITHUB_EVENT_NAME } = process.env;
  const lane = process.argv[2];
  const plan = JSON.parse(PLAN);
  if (lane === "matrix") {
    const enabled = GITHUB_EVENT_NAME === "pull_request" && ENABLED === "true";
    const include = lanes(plan, GITHUB_SHA, enabled);
    appendFileSync(GITHUB_OUTPUT, "matrix=" + JSON.stringify({ include }) + "\n");
    appendFileSync(GITHUB_STEP_SUMMARY, "\nScheduled checks: " + include.map(row => row.lane).join(", ") + "\n");
  } else {
    if (lane === "fast" && !eligible(plan, GITHUB_SHA)) throw Error("Invalid or stale fast plan");
    if (lane === "fast" && plan.web === "true" && !process.env.WHYJ_WEB_ACCEPTANCE_BROWSER_ROOT) {
      throw Error("Web acceptance requires the browser runtime");
    }
    process.exitCode = execute(commands(lane, plan));
  }
}
