import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import { commands, execute, lanes } from "./ci-run.mjs";
import { classify } from "./ci-plan.mjs";

const sha = "a".repeat(40);
function targets(...files) {
  const { reasons, ...selection } = classify(files);
  return { ...Object.fromEntries(Object.entries(selection).map(([k,v]) => [k, String(v)])),
    mode: ["L0","L1"].includes(selection.level) ? "fast" : "full", tested_sha: sha, version: "1" };
}

test("shadow, opt-in and malformed plans select the expected matrix", () => {
  const docs = targets("docs/prd.md");
  const full = ["linux","win1","win2","win3"];
  const jobs = (plan, enabled) => lanes(plan, sha, enabled).map(row => row.lane);
  assert.deepEqual(jobs(docs, false), ["fast", ...full]);
  assert.deepEqual(jobs(docs, true), ["fast"]);
  for (const plan of [targets("src/index.ts"), targets("bun.lock"), { ...docs, mode: "full" },
    { ...docs, version: "0" }, { ...docs, level: "L1" }, { ...docs, tested_sha: "b".repeat(40) },
    { ...docs, web: undefined }, {}]) assert.deepEqual(jobs(plan, true), full);
});

test("module commands preserve callers, Web acceptance and mixed documentation", () => {
  const fast = (...paths) => commands("fast", targets(...paths)).map(x => x.join(" "));
  assert.deepEqual(fast("docs/prd.md"), ["run check:quality","run docs:build","run check:docs"]);
  assert.deepEqual(fast("README.md"), ["run check:quality","run build"]);
  const mixed = fast("apps/web/src/components/Markdown.tsx", "src/quant/relative-return.ts", "docs/prd.md");
  for (const name of ["check:docs", "build", "web:check", "cli:smoke", "typecheck", "check:architecture", "test:fence"]) {
    assert.ok(mixed.includes("run " + name), name);
  }
  const suite = mixed.find(x => x.startsWith("test "));
  for (const pattern of ["./src/quant", "portfolio-relative-claims.test.ts", "tsp-backtest-benchmark.test.ts",
    "observation-backtest-portfolio-entry.test.ts"]) assert.ok(suite.includes(pattern), pattern);
});

test("all three shards keep the root suite and every other release command runs once", () => {
  const steps = [1,2,3].flatMap(i => commands("win" + i));
  assert.deepEqual(steps.filter(s => s[0] === "test"), [1,2,3].map(i =>
    ["test","--shard=" + i + "/3","./src","./apps/tui","./apps/cli","./tests"]));
  const scripts = JSON.parse(readFileSync("package.json")).scripts;
  const expected = scripts["check:release"].replace("npm test", scripts.test).split(" && ").filter(x => x.startsWith("npm run "));
  assert.deepEqual(steps.filter(s => s[0] === "run").map(s => "npm " + s.join(" ")), expected);
  assert.deepEqual(commands("linux"), [["run", "check:release"]]);
  assert.throws(() => commands("win4"));
});

test("failed or terminated subprocesses stop the lane without executing later commands", () => {
  for (const status of [1, 42, null]) {
    let count = 0;
    assert.equal(execute([["test"], ["run","build"]], () => { count++; return { status }; }), status ?? 1);
    assert.equal(count, 1);
  }
});

// The aggregator itself runs on Ubuntu.
test("missing, skipped, cancelled and failed upstream jobs all block CI required",
  { skip: process.platform === "win32" }, () => {
    const workflow = parse(readFileSync(".github/workflows/ci.yml","utf8"));
    assert.equal(workflow.on.pull_request, null);
    const { required, check } = workflow.jobs;
    assert.equal(check.strategy["fail-fast"], false);
    for (const result of ["failure","skipped","cancelled","","success"]) {
      for (const key of ["PLAN_RESULT", "CHECK_RESULT"]) {
        const env = { PLAN_RESULT: "success", CHECK_RESULT: "success", [key]: result };
        const run = spawnSync("bash", ["-c", required.steps[0].run], { env });
        assert.equal(run.status === 0, result === "success");
      }
    }
  });
