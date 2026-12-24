// Read only the bounded, versioned evidence in Actions step names. Never use PR logs as markup.
const evidence = /^CI evidence v1 PR ([1-9]\d*) base ([0-9a-f]{40}) head ([0-9a-f]{40}) tested ([0-9a-f]{40}) level (L[0-3]) targets ([01]{5})$/;
const success = item => item?.conclusion === "success";
const seconds = ms => Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
const start = job => Date.parse(job?.started_at);
const end = job => Date.parse(job?.completed_at);
const duration = job => end(job) - start(job);
const unique = (rows, match) => {
  const found = (rows ?? []).filter(match);
  return found.length === 1 ? found[0] : null;
};
const step = (job, name) => unique(job?.steps, s => s.name === name);
const job = (run, name) => unique(run?.jobs, j => j.name === name);

function receipt(source) {
  const marker = unique(source?.steps, s => s.name?.startsWith("CI evidence "));
  const match = success(marker) && evidence.exec(marker.name);
  if (!match) return null;
  const [, number, base, head, tested, level, targets] = match;
  const pr = Number(number);
  if (!Number.isSafeInteger(pr)) return null;
  const modules = ["web", "quant", "npm"].filter((_, i) => targets[i + 2] === "1");
  const category = {
    L0: targets[1] === "1" ? "site" : "docs",
    L1: modules.length > 1 ? "mixed" : modules[0],
    L2: "cross", L3: "full"
  }[level];
  if ((level === "L0" && (modules.length || targets === "00000")) ||
      (level === "L1" && !modules.length) || (["L2", "L3"].includes(level) && targets !== "11111")) return null;
  return { pr, base, head, tested, level, targets, category };
}

export function measure(ci, desktop) {
  const plan = job(ci, "plan"), gate = job(ci, "CI required"), win = job(desktop, "Desktop required");
  const a = receipt(plan), b = receipt(win);
  const row = {
    pr: null, base: null, head: null, tested: null, level: null, targets: null, category: null,
    mode: "unknown", ciSec: null, desktopSec: null, waitSec: null, queueSec: null, runnerSec: null,
    fastSec: null, fullSec: null, packCount: null, slowest: null
  };
  const result = (signal, reason) => ({ ...row, signal, reason });
  const incomplete = reason => result("incomplete", reason);
  if (!ci || !desktop) {
    Object.assign(row, a ?? b);
    return result("unpaired", "Waiting for the other workflow");
  }

  const fast = job(ci, "Release checks (fast)");
  const refs = ["linux","win1","win2","win3"].map(lane => job(ci, "Release checks (" + lane + ")"));
  const lanes = [fast, ...refs].filter(Boolean);
  const jobs = [plan, ...lanes, gate, win];
  if (a && b && JSON.stringify(a) === JSON.stringify(b) && a.head === ci.head_sha && b.head === desktop.head_sha) {
    Object.assign(row, a);
  }
  if ([ci, desktop, ...jobs].some(j => j?.conclusion === "cancelled")) return result("cancelled", "Run cancelled");
  if (!row.tested) return incomplete("Missing, invalid or mismatched plan receipts");
  if (!jobs.every(Boolean) || (ci.jobs ?? []).filter(j => j.name?.startsWith("Release checks")).length !== lanes.length) {
    return incomplete("Missing or duplicate jobs");
  }
  const low = row.level === "L0" || row.level === "L1";
  if (low !== Boolean(fast) || ((!fast || refs.some(Boolean)) && !refs.every(Boolean))) {
    return incomplete("Unexpected lane selection");
  }
  row.mode = fast ? (refs[0] ? "shadow" : "fast") : "full";
  const pack = step(win, "Package Windows installers");
  if (pack?.conclusion === "skipped") row.packCount = 0;
  if (["success","failure"].includes(pack?.conclusion)) row.packCount = 1;

  // A retry may reuse jobs from an earlier attempt or finish hours after its peer.
  // Preserve the verdict without counting old jobs or the time before a manual retry.
  const retry = ci.run_attempt > 1 || desktop.run_attempt > 1;
  if (desktop.run_attempt > 1 && win.run_attempt !== desktop.run_attempt) row.packCount = null;
  const first = Math.min(start(plan), start(win));
  const queued = Date.parse(ci.created_at), desktopQueued = Date.parse(desktop.created_at);
  const timed = queued <= start(plan) && desktopQueued <= start(win) &&
    jobs.every(j => seconds(duration(j)) !== null) &&
    lanes.every(j => start(j) >= start(plan) && end(j) <= end(gate));
  if (!retry && timed) {
    row.ciSec = seconds(end(gate) - start(plan));
    row.desktopSec = seconds(duration(win));
    row.waitSec = seconds(Math.max(end(gate), end(win)) - first);
    row.queueSec = seconds(first - Math.min(queued, desktopQueued));
    row.runnerSec = seconds(jobs.reduce((sum, j) => sum + duration(j), 0));
    row.slowest = jobs.reduce((x, y) => duration(x) > duration(y) ? x : y).name;
    if (fast) row.fastSec = seconds(end(fast) - start(plan));
    if (refs[0]) row.fullSec = seconds(Math.max(...refs.map(end)) - start(plan));
  }

  const lanePassed = lane => success(lane) && success(step(lane, "Run selected checks")) &&
    success(step(lane, "Record the tested revision for this lane"));
  if (row.mode === "shadow" && lanePassed(fast) && [...refs, win].some(j => j.conclusion === "failure")) {
    return result("suspect", "Fast passed and a full check failed. Investigate before rollout");
  }
  const outcomes = [ci, desktop, ...jobs];
  if (outcomes.some(j => ["failure", "timed_out"].includes(j.conclusion))) return result("failed", "Required checks failed");
  if (!outcomes.every(success) || !lanes.every(lanePassed) || !success(step(gate, "Require every platform to succeed"))) {
    return incomplete("Missing or skipped CI checks");
  }

  const full = row.mode !== "fast";
  const required = [
    ["Require every selected Desktop check", true], ["Validate all selected steps before candidate upload", true],
    ["Prepare bundled runtimes", full], ["Package Windows installers", full],
    ["Install and exercise the shipped application", full],
    ["Load staged Web assets in Electron", full || row.targets[2] === "1"],
    ["Replay the backtest benchmark with the compiled CLI", row.targets[3] === "1"]
  ];
  if (required.some(([name, run]) => step(win, name)?.conclusion !== (run ? "success" : "skipped"))) {
    return incomplete("Desktop checks disagree with the plan");
  }
  if (!timed) return incomplete("Missing or inconsistent job timing");
  return result("pass", retry ? "Retry passed. Timings excluded" : "Selected checks passed");
}
