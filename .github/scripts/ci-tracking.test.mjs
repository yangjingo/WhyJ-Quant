import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { track, updateLedger } from "./ci-tracking.mjs";

const body = "Human plan\n<!-- ci10:start -->\n等待首个真实 PR 样本。\n<!-- ci10:end -->\nHuman notes";
const head = "a".repeat(40), base = "b".repeat(40), tested = "c".repeat(40);
const repo = { id: 1, owner: { login: "owner" }, full_name: "owner/repo" };
const sample = { pr: 1, head, repo: repo.full_name, category: "full", mode: "full", waitSec: 42,
  signal: "pass", ciId: 100, desktopId: 101, ciAttempt: 1, desktopAttempt: 1 };

test("ledger preserves human sections, replaces outdated green samples and ignores old retries", () => {
  const first = updateLedger(body, sample);
  assert.equal(updateLedger(first, sample), first);
  const next = { ...sample, head: tested, ciId: 102, desktopId: null, signal: "unpaired", waitSec: null };
  const pending = updateLedger(first, next);
  assert.match(pending, /未配对 1/);
  assert.match(pending, /通过 0/);
  assert.equal(updateLedger(pending, sample), null);
  const final = updateLedger(pending, { ...sample, head: tested, ciId: 102, desktopId: 103 });
  assert.match(final, /通过 1/);
  assert.match(final, /^Human plan[\s\S]*Human notes$/);
  assert.equal(updateLedger(final, next), null);
  assert.equal(updateLedger(updateLedger(first, { ...sample, ciAttempt: 2 }), sample), null);
  for (const invalid of ["", body + body, body.replace("等待首个真实 PR 样本。", "notes")]) {
    assert.throws(() => updateLedger(invalid, sample));
  }
});

function fixture() {
  const pr = { number: 1, head: { repo, sha: head, ref: "ci/test" }, base: { repo }, changed_files: 4 };
  const run = { id: 100, head_repository: repo, head_sha: head, head_branch: pr.head.ref,
    event: "pull_request", path: ".github/workflows/ci.yml", status: "completed", run_attempt: 1,
    pull_requests: [], conclusion: "success" };
  const peer = { ...run, id: 101, path: ".github/workflows/desktop.yml" };
  const name = `CI evidence v1 PR 1 base ${base} head ${head} tested ${tested} level L3 targets 11111`;
  const jobs = job => ({ jobs: [{ name: job, steps: [{ name, conclusion: "success" }] }] });
  const api = {
    "actions/runs/100": run, "actions/runs/101": peer, "pulls/1": pr, pulls: [pr],
    "actions/runs": { workflow_runs: [run, peer] },
    "actions/runs/100/jobs": jobs("plan"), "actions/runs/101/jobs": jobs("Desktop required"),
    ["git/commits/" + tested]: { parents: [{ sha: base }, { sha: head }] },
    "issues/1087": { body }, "issues/1/comments": [{ user: { login: "human" }, body: "<!-- ci10:pr:v1 -->" }]
  };
  const writes = [];
  const request = async (method, path, params) => {
    if (method === "GET") {
      assert.ok(api[path], path);
      return api[path];
    }
    writes.push([method, path]);
    if (method === "POST") api[path].push({ id: 42, user: { login: "github-actions[bot]" }, ...params });
    else if (path === "issues/comments/42") Object.assign(api["issues/1/comments"][1], params);
    else Object.assign(api[path], params);
  };
  return { run, peer, pr, api, request, writes };
}

test("pairs by revision, reconciles a pending peer and never edits human comments", async () => {
  const { request, peer, api, writes } = fixture();
  peer.status = "in_progress";
  assert.match(await track(request, 100), /未配对/);
  peer.status = "completed";
  assert.match(await track(request, 101), /证据不足/);
  await track(request, 100);
  assert.deepEqual(writes, [["PATCH", "issues/1087"], ["POST", "issues/1/comments"],
    ["PATCH", "issues/1087"], ["PATCH", "issues/comments/42"]]);
  api["git/commits/" + tested].parents.reverse();
  assert.match(await track(request, 101), /parents disagree/);
});

test("unrelated, obsolete or ambiguous runs never write", async () => {
  for (const change of [f => f.run.event = "push", f => f.run.path = ".github/workflows/other.yml",
    f => f.pr.head.sha = base, f => f.api.pulls.push(f.pr),
    f => f.api["actions/runs"].workflow_runs.push({ ...f.run, id: 105 })]) {
    const f = fixture();
    change(f);
    await track(f.request, 100);
    assert.deepEqual(f.writes, []);
  }
});

test("only main supplies publisher code, both required gates stay read-only", () => {
  const workflow = name => parse(readFileSync(new URL("../workflows/" + name + ".yml", import.meta.url), "utf8"));
  const report = workflow("ci-tracking");
  assert.deepEqual(report.on.workflow_run.workflows, ["CI", "Windows desktop"]);
  assert.equal(report.concurrency.queue, "max");
  assert.equal(report.jobs.report.steps[0].with.ref, "${{ github.sha }}");
  assert.equal(report.jobs.report.steps[0].with["persist-credentials"], false);
  assert.deepEqual(report.permissions, {});
  assert.deepEqual(report.jobs.report.permissions, {
    contents: "read", actions: "read", "pull-requests": "write", issues: "write"
  });
  assert.match(report.jobs.report.if, /github\.ref == 'refs\/heads\/main'/);
  for (const name of ["ci","desktop"]) {
    const w = workflow(name);
    assert.ok(Object.values(w.permissions).every(v => v === "read"));
    const steps = (w.jobs.plan ?? w.jobs.windows).steps;
    assert.ok(steps.some(s => s.name?.startsWith("CI evidence v1 ")));
  }
});
