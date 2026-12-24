import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { desktopChecks, verifyDesktop } from "./desktop-gate.mjs";

const sha = "e".repeat(40);
const docs = { version: "1", tested_sha: sha, level: "L0", mode: "fast", web: "false", quant: "false", docs: "true", site: "false", npm: "false" };
const web = { ...docs, level: "L1", web: "true" };
const quant = { ...docs, level: "L1", quant: "true" };
const select = plan => desktopChecks(plan, "pull_request", "true", sha);

test("only validated, opted-in low-risk PRs omit the installer", () => {
  assert.deepEqual(select(docs), { full: false, build: false, render: false, replay: false });
  assert.deepEqual(select(web), { full: false, build: true, render: true, replay: false });
  assert.deepEqual(select(quant), { full: false, build: true, render: false, replay: true });
  assert.deepEqual(select({ ...quant, web: "true" }), { full: false, build: true, render: true, replay: true });
  for (const level of ["L2", "L3", ""]) assert.ok(select({ ...web, level }).full);
  for (const event of ["push", "workflow_dispatch", "workflow_call"]) assert.ok(desktopChecks(web, event, "true", sha).full);
  for (const enabled of [undefined, "false", "TRUE"]) assert.ok(desktopChecks(web, "pull_request", enabled, sha).full);
  assert.ok(select({ ...web, quant: undefined }).full);
  assert.ok(select({ ...web, version: "old" }).full);
  assert.ok(select({ ...web, tested_sha: "f".repeat(40) }).full);
  assert.ok(select({ ...docs, mode: "full" }).full);
});

test("the same candidate must pass every selected step and skip only excluded steps", () => {
  const steps = Object.fromEntries("plan scope policy dependencies desktop online prepare build render replay integration installer install accepted candidate"
    .split(" ").map(id => [id, { outcome: "success" }]));
  const shadow = desktopChecks(quant, "pull_request", undefined, sha);
  verifyDesktop(shadow, steps);
  const { accepted, candidate, ...before } = steps;
  verifyDesktop(shadow, before, true);
  for (const outcome of ["skipped", "failure", "cancelled", undefined]) {
    assert.throws(() => verifyDesktop(shadow, { ...before, integration: { outcome } }, true), /integration/);
  }
  for (const id in steps) {
    for (const outcome of ["skipped", "failure", "cancelled", undefined]) {
      assert.throws(() => verifyDesktop(shadow, { ...steps, [id]: { outcome } }), new RegExp(id));
    }
  }
  for (const id of ["online", "prepare", "integration", "installer", "install", "candidate", "replay"]) steps[id].outcome = "skipped";
  verifyDesktop(select(web), steps);
  assert.throws(() => verifyDesktop(select(web), { ...steps, candidate: { outcome: "success" } }), /candidate/);
});

test("removing one staged renderer script fails before Electron starts", t => {
  const cwd = mkdtempSync(join(tmpdir(), "desktop-check-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ["apps/desktop/dist", "apps/web/dist", "apps/desktop/runtime/web"]) {
    mkdirSync(join(cwd, dir), { recursive: true });
    writeFileSync(join(cwd, dir, "renderer.js"), "fixture");
  }
  const run = () => execFileSync(process.execPath, [fileURLToPath(new URL("./desktop-gate.mjs", import.meta.url)), "assets"],
    { cwd, stdio: "pipe" });
  run();
  rmSync(join(cwd, "apps/desktop/runtime/web/renderer.js"));
  assert.throws(run, /Packaged Web assets differ/);
});
