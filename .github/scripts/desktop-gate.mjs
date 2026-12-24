import { checkPackageLayout } from "../../apps/desktop/scripts/package-layout.mjs";
import { eligible } from "./ci-run.mjs";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function desktopChecks(plan, event, enabled, sha) {
  const web = plan.web === "true";
  const quant = plan.quant === "true";
  const fast = event === "pull_request" && eligible(plan, sha);
  const full = !fast || enabled !== "true";
  return { full, build: full || web || quant, render: full || web, replay: quant };
}

export function verifyDesktop(checks, steps, beforeUpload = false) {
  const { full, build, render, replay } = checks;
  const expected = { plan: true, scope: true, policy: true, dependencies: build, desktop: build, build, render, replay,
    online: full, prepare: full, integration: full, installer: full, install: full };
  if (!beforeUpload) Object.assign(expected, { accepted: true, candidate: full });
  for (const [name, required] of Object.entries(expected)) {
    assert.equal(steps[name]?.outcome, required ? "success" : "skipped", name + " has an unexpected outcome");
  }
}

function verifyInputs() {
  const desktop = JSON.parse(readFileSync("apps/desktop/package.json", "utf8"));
  assert.equal(desktop.version, JSON.parse(readFileSync("package.json", "utf8")).version);
  assert.equal(desktop.build.extraResources[0].from, "runtime");
  for (const file of ["src/index.ts", "apps/desktop/src/host.ts", "apps/desktop/src/main.ts", "apps/web/index.html",
    "notes/quant/funder.md", "notes/quant/notes.md", "LICENSE", "apps/desktop/python-requirements.txt",
    "apps/desktop/assets/online-installer.nsi", "apps/desktop/" + desktop.build.win.icon, "apps/desktop/" + desktop.build.nsis.include]) {
    assert.ok(statSync(file).isFile(), "Expected Desktop input " + file);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { PLAN, GITHUB_EVENT_NAME, WHYJ_CI_TIERED, GITHUB_SHA, PR_HEAD, STEPS, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  if (process.argv[2] === "assets") {
    checkPackageLayout({ app: "apps/desktop/dist", runtime: "apps/desktop/runtime", sourceWeb: "apps/web/dist", archivePaths: [] });
    process.exit(0);
  }
  const plan = JSON.parse(PLAN);
  const checks = desktopChecks(plan, GITHUB_EVENT_NAME, WHYJ_CI_TIERED, GITHUB_SHA);
  if (process.argv[2] === "verify" || process.argv[2] === "before-upload") {
    verifyDesktop(checks, JSON.parse(STEPS), process.argv[2] === "before-upload");
  } else {
    verifyInputs();
    assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), GITHUB_SHA);
    for (const [key, value] of Object.entries(checks)) appendFileSync(GITHUB_OUTPUT, key + "=" + value + "\n");
    appendFileSync(GITHUB_STEP_SUMMARY, `Desktop · ${plan.level} · head ${PR_HEAD || GITHUB_SHA} · tested ${GITHUB_SHA}\n\n` +
      `Validated Desktop inputs and versions. ${JSON.stringify(checks)}\n\n` +
      (checks.full ? "Require installation before candidate upload.\n" : "No installer built or published for this limited PR.\n"));
  }
}
