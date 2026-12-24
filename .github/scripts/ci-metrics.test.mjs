import test from "node:test";
import assert from "node:assert/strict";
import { measure } from "./ci-metrics.mjs";

const time = seconds => new Date(seconds * 1000).toISOString();
const base = "a".repeat(40), head = "b".repeat(40), tested = "c".repeat(40);
const step = (name, active = true) => ({ name, conclusion: active ? "success" : "skipped" });
const job = (name, from, until, ...steps) => ({
  name, started_at: time(from), completed_at: time(until), conclusion: "success", steps
});

function runs(mode = "shadow", level = "L1", targets = "10100") {
  const marker = `CI evidence v1 PR 1088 base ${base} head ${head} tested ${tested} level ${level} targets ${targets}`;
  const meta = { created_at: time(1), head_sha: head, conclusion: "success" };
  const full = mode !== "fast", last = full ? 109 : 29;
  const lanes = [...(mode === "full" ? [] : ["fast"]), ...(full ? ["linux","win1","win2","win3"] : [])];
  const ci = { ...meta, jobs: [
    job("plan", 4, 6, step(marker)),
    ...lanes.map(name => job("Release checks (" + name + ")", 9, name === "fast" ? 29 : 109,
      step("Run selected checks"), step("Record the tested revision for this lane"))),
    job("CI required", last + 2, last + 3, step("Require every platform to succeed"))
  ] };
  const desktop = { ...meta, jobs: [
    job("Desktop required", 5, full ? 205 : 25, step(marker),
      step("Prepare bundled runtimes", full), step("Package Windows installers", full),
      step("Install and exercise the shipped application", full),
      step("Load staged Web assets in Electron", full || targets[2] === "1"),
      step("Replay the backtest benchmark with the compiled CLI", targets[3] === "1"),
      step("Validate all selected steps before candidate upload"), step("Require every selected Desktop check")),
    { name: "publish", conclusion: "skipped" }
  ] };
  return [ci, desktop];
}

test("same-revision shadow compares only CI lanes and accounts for the parallel Desktop gate", () => {
  assert.deepEqual(measure(...runs()), {
    pr: 1088, base, head, tested, level: "L1", targets: "10100", category: "web", mode: "shadow",
    ciSec: 108, desktopSec: 200, waitSec: 201, queueSec: 3, runnerSec: 623, fastSec: 25,
    fullSec: 105, packCount: 1, slowest: "Desktop required", signal: "pass", reason: "Selected checks passed"
  });
});

test("only selected comparisons are reported, with no fabricated full or fast timings", () => {
  for (const [level, flags, category] of [
    ["L0","10000","docs"], ["L0","11000","site"], ["L1","00010","quant"], ["L1","10001","npm"],
    ["L1","00110","mixed"], ["L2","11111","cross"], ["L3","11111","full"]
  ]) {
    const full = level === "L2" || level === "L3";
    const row = measure(...runs(full ? "full" : "fast", level, flags));
    assert.equal(row.signal, "pass", category);
    assert.equal(row.category, category);
    assert.equal(row.packCount, Number(full));
    assert.equal(row.fastSec, full ? null : 25);
    assert.equal(row.fullSec, full ? 105 : null);
  }
});

test("unpaired, cancelled, failed and suspect runs are distinct", () => {
  const [ci, desktop] = runs();
  assert.equal(measure(ci, null).signal, "unpaired");
  desktop.conclusion = "cancelled";
  assert.equal(measure(ci, desktop).signal, "cancelled");
  desktop.conclusion = "success";
  ci.conclusion = ci.jobs[2].conclusion = "failure";
  assert.equal(measure(ci, desktop).signal, "suspect");
  ci.jobs[1].conclusion = "failure";
  assert.equal(measure(ci, desktop).signal, "failed");
});

test("missing and inconsistent evidence never makes a successful sample", () => {
  for (const mutate of [
    ci => { ci.head_sha = base; },
    ci => { ci.jobs[0].steps[0].conclusion = "skipped"; },
    ci => { ci.jobs[0].steps.push(ci.jobs[0].steps[0]); },
    ci => { ci.jobs.splice(2, 1); },
    ci => { ci.jobs.push(ci.jobs[1]); },
    ci => { ci.jobs[1].steps.pop(); },
    ci => { ci.jobs[1].completed_at = null; },
    ci => { ci.jobs.at(-1).conclusion = "skipped"; },
    (_, win) => { win.jobs[0].steps[2].conclusion = "skipped"; },
    (_, win) => { win.jobs[0].steps[0].name += " arbitrary text"; },
    ...["1088", base, head, tested, "L1", "10100"].map(part => (_, win) => {
      const marker = win.jobs[0].steps[0];
      marker.name = marker.name.replace(part, ({ "1088":"1089", L1:"L0", "10100":"10010" })[part] ?? "e".repeat(40));
    })
  ]) {
    const pair = runs();
    mutate(...pair);
    assert.equal(measure(...pair).signal, "incomplete", String(mutate));
  }
  assert.equal(measure(...runs("fast", "L2", "11111")).signal, "incomplete");
  assert.equal(measure(...runs("full", "L1", "10100")).signal, "incomplete");
});

test("staggered workflows measure the initial queue once and reject impossible scheduling", () => {
  const [ci, desktop] = runs();
  desktop.created_at = time(3);
  desktop.jobs[0].started_at = time(12);
  const row = measure(ci, desktop);
  assert.equal(row.queueSec, 3);
  assert.equal(row.waitSec, 201);
  assert.equal(row.desktopSec, 193);
  for (const created of [undefined, time(13)]) {
    desktop.created_at = created;
    const invalid = measure(ci, desktop);
    assert.equal(invalid.signal, "incomplete");
    assert.equal(invalid.queueSec, null);
  }
});

test("retry verdicts exclude reused jobs and time spent waiting for a manual rerun", () => {
  const [ci, desktop] = runs();
  ci.run_attempt = 2;
  ci.jobs.at(-1).started_at = time(3600);
  ci.jobs.at(-1).completed_at = time(3605);
  const row = measure(ci, desktop);
  assert.equal(row.signal, "pass");
  for (const field of ["ciSec", "desktopSec", "runnerSec", "queueSec", "waitSec", "fullSec", "fastSec"]) {
    assert.equal(row[field], null);
  }
  desktop.run_attempt = 2;
  assert.equal(measure(ci, desktop).packCount, null);
});

test("Desktop failures prompt investigation only with a successful fast comparator", () => {
  for (const [mode, level, flags, signal] of [
    ["shadow", "L1", "00100", "suspect"], ["full", "L2", "11111", "failed"], ["fast", "L1", "00100", "failed"]
  ]) {
    const [ci, desktop] = runs(mode, level, flags);
    desktop.conclusion = desktop.jobs[0].conclusion = "failure";
    assert.equal(measure(ci, desktop).signal, signal);
  }
});
