import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classify } from "./ci-plan.mjs";

test("docs, site, npm, Web and quant changes accumulate without order dependence", () => {
  const docs = ["docs/blog/01-own-the-harness.md", "docs/blog/images/01-harness.svg"];
  const site = [...docs, "site/public/styles.css"];
  assert.equal(classify(site).level, "L0");
  assert.equal(classify(docs).site, false);
  assert.equal(classify(site).site, true);
  for (const [key, paths] of [
    ["npm", ["README.md", "CHANGELOG.md"]],
    ["web", ["apps/web/src/components/Markdown.tsx", "apps/web/src/styles/app.css", "apps/web/test/markdown.test.tsx"]],
    ["quant", ["src/quant/relative-return.ts", "src/quant/test/relative-return.test.ts"]],
  ]) {
    for (const file of paths) {
      const plan = classify([file, ...docs]);
      assert.equal(plan.level, "L1", file);
      assert.equal(plan[key], true, file);
      assert.equal(plan.docs, true);
    }
  }
  const all = [...site, "CHANGELOG.md", "src/quant/relative-return.ts", "apps/web/src/presentation.ts"];
  for (const paths of [all, all.toReversed()]) {
    const { reasons, ...plan } = classify(paths);
    assert.deepEqual(plan, { level: "L1", docs: true, site: true, web: true, quant: true, npm: true });
    assert.equal(reasons.length, paths.length);
  }
});

test("reviewed presentation changes stay fast until they touch shared wiring", () => {
  const presentation = ["apps/web/README.md", "apps/web/dev/session-stream-bench.mjs", "apps/web/dev/review-host-evidence.mjs",
    "apps/web/src/components/Research.tsx", "apps/web/src/components/Markdown.tsx", "apps/web/src/styles/app.css",
    "apps/web/test/answer-format.test.tsx", "apps/web/test/markdown.test.tsx", "docs/quant-harness/web-ui.md"];
  const plan = classify(presentation);
  assert.equal(plan.level, "L1");
  assert.ok(plan.web && plan.docs);
  assert.equal(classify([...presentation, "apps/web/src/Workbench.tsx"]).level, "L2");
  assert.equal(classify([...presentation, ".github/workflows/web-evidence.yml"]).level, "L3");
});

test("shared entry points, packaged notes and platform paths always outweigh fast inputs", () => {
  for (const file of ["apps/web/src/client/host.ts", "apps/web/vite.config.ts", "apps/cli/src/index.ts",
    "src/app/host/run.ts", "src/storage/test/resource-leases.test.ts", "apps/desktop/assets/installer.nsh",
    "notes/quant/notes.md", "notes/quant/funder.md", "LICENSE"]) {
    assert.equal(classify(["docs/prd.md", file, "site/public/styles.css"]).level, "L2", file);
  }
});

test("unknown inputs, policy, lockfiles and malformed change lists require full CI", () => {
  for (const files of [[], null, "docs/prd.md", [null], ["docs/../README.md"], ["docs/x\n.md"],
    [".github/workflows/ci.yml"], [".github/scripts/ci-plan.mjs"], ["bun.lock"], ["apps/web/bun.lock"],
    ["apps/desktop/python-requirements.txt"], ["package.json"], ["docs/blog/build.ts"],
    ["src/quant/rsi.ts"], ["src/quant/statistics.ts"], ["src/quant/tsp-indicators.ts"],
    ["docs/prd.md", "src/index.ts", "unknown.md"], ["missing.ts", "docs/prd.md"]]) {
    assert.equal(classify(files).level, "L3", JSON.stringify(files));
  }
});

test("CLI compares the full PR against its common ancestor and reports both sides of moves", t => {
  const cwd = mkdtempSync(join(tmpdir(), "ci-plan-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const isolated = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (...args) => execFileSync("git", args, { cwd, env: isolated, encoding: "utf8" }).trim();
  git("init", "--quiet");
  // Build synthetic PR history entirely inside the temporary repository.
  const blob = git("hash-object", "-w", "--stdin");
  function revision(paths, ...parents) {
    git("read-tree", "--empty");
    const input = paths.map(path => `100644 ${blob}\t${path}\n`).join("");
    execFileSync("git", ["update-index", "--index-info"], { cwd, env: isolated, input });
    return git("-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit-tree",
      git("write-tree"), "-m", "fixture", ...parents.flatMap(parent => ["-p", parent]));
  }
  const common = revision(["src/index.ts", "docs/prd.md"]);
  const base = revision(["package.json", "src/index.ts", "docs/prd.md"], common);
  const moved = revision(["docs/README.md", "docs/prd.md"], common);
  const deleted = revision(["src/index.ts"], common);
  const merge = revision(["package.json", "src/index.ts"], base, deleted);
  const script = fileURLToPath(new URL("./ci-plan.mjs", import.meta.url));
  let attempt = 0;
  function run(head, event = "pull_request", target = base, checkout = head, sha = checkout) {
    git("update-ref", "HEAD", checkout);
    const file = join(cwd, String(++attempt));
    const env = { ...isolated, PR_BASE: target, PR_HEAD: head, PR_NUMBER: "17", GITHUB_EVENT_NAME: event, GITHUB_SHA: sha,
      GITHUB_OUTPUT: file + ".out", GITHUB_STEP_SUMMARY: file + ".md" };
    execFileSync(process.execPath, [script], { cwd, env });
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8");
    assert.ok(summary.includes(target) && summary.includes("CI plan v1"));
    return Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, "utf8").trim().split("\n").map(s => s.split("=")));
  }
  assert.equal(run(moved).level, "L2");
  assert.equal(run(deleted, "pull_request", base, merge).level, "L0");
  assert.equal(run(deleted, "pull_request", base, merge, common).level, "L3");
  assert.equal(run(moved, "pull_request", base, merge).level, "L3");
  assert.deepEqual(run(deleted), { level: "L0", docs: "true", site: "false", web: "false", quant: "false", npm: "false", mode: "fast", tested_sha: deleted, version: "1",
    evidence: `PR 17 base ${base} head ${deleted} tested ${deleted} level L0 targets 10000` });
  const host = revision(["src/index.ts", "src/app/host/run.ts", "docs/prd.md"], common);
  const manyDocs = Array.from({ length: 150 }, (_, i) => `docs/chapter-${i}.md`);
  const next = revision(["src/index.ts", "src/app/host/run.ts", ...manyDocs], host);
  assert.equal(run(next).level, "L2");
  assert.equal(run(next, "pull_request", host).level, "L0");
  for (const event of ["push", "workflow_dispatch", "workflow_call"]) assert.equal(run(deleted, event).mode, "full");
  for (const head of [common, "a".repeat(40), ""]) assert.equal(run(head, "pull_request", base, common).level, "L3");
});
