import { measure } from "./ci-metrics.mjs";
import { renderDashboard, renderReport } from "./ci-dashboard.mjs";

const ledger = "issues/1087";
const start = "<!-- ci10:start -->", end = "<!-- ci10:end -->";
const tag = "<!-- ci10:pr:v1 -->";
const workflows = [".github/workflows/ci.yml", ".github/workflows/desktop.yml"];
const id = n => Number.isSafeInteger(n) && n > 0;
const newest = row => Math.max(row.ciId ?? 0, row.desktopId ?? 0);

// Keep a bounded, data-only window in the linked issue. The detailed record lives on its PR.
const keys = ["head", "pr", "category", "mode", "signal", "fastSec", "fullSec", "waitSec", "runnerSec",
  "ciId", "ciAttempt", "desktopId", "desktopAttempt"];
export function updateLedger(body, row) {
  const pieces = body.split(start);
  const tail = pieces[1]?.split(end);
  if (pieces.length !== 2 || tail.length !== 2 || pieces[0].includes(end)) throw Error("Invalid CI-10 markers");
  const [section, suffix] = tail;
  const match = section.match(/<!-- ci10:data ([a-zA-Z0-9+/=]+) -->/);
  if (!match && !section.includes("等待首个真实 PR 样本。")) throw Error("Missing CI-10 history");
  const history = match ? JSON.parse(Buffer.from(match[1], "base64").toString("utf8")) : [];
  const rows = history.map(values => Object.fromEntries(keys.map((key, i) => [key, values[i]])));
  const previous = rows.find(r => r.pr === row.pr);
  if (previous && newest(previous) > newest(row)) return null;
  if (previous && previous.head === row.head) {
    for (const k of ["ci", "desktop"]) {
      const oldId = previous[k + "Id"], newId = row[k + "Id"];
      if (oldId > (newId ?? 0) || (oldId === newId && previous[k + "Attempt"] > row[k + "Attempt"])) return null;
    }
  }
  const current = [row, ...rows.filter(r => r.pr !== row.pr)].sort((a,b) => newest(b) - newest(a)).slice(0, 150);
  const data = Buffer.from(JSON.stringify(current.map(r => keys.map(k => r[k])))).toString("base64");
  const dashboard = renderDashboard(current.map(r => ({ ...r, repo: row.repo })));
  const next = pieces[0] + start + "\n" + dashboard + "\n\n<!-- ci10:data " + data + " -->\n" + end + suffix;
  if (next.length > 65536) throw Error("CI-10 issue exceeds GitHub size limit");
  return next;
}

async function pageAll(get, path, params = {}) {
  const result = [];
  for (let page = 1; ; page++) {
    const items = await get(path, { ...params, per_page: 100, page });
    result.push(...items);
    if (items.length < 100) return result;
  }
}

async function resolvePR(get, run) {
  const owner = run.head_repository?.owner?.login;
  if (!owner || !run.head_branch) return;
  const linked = run.pull_requests ?? [];
  const candidates = linked.length ? linked :
    await pageAll(get, "pulls", { state: "all", head: owner + ":" + run.head_branch });
  const matches = candidates.filter(p => p.head.sha === run.head_sha && p.head.ref === run.head_branch &&
    p.head.repo?.id === run.head_repository.id);
  if (matches.length !== 1 || !id(matches[0].number)) return;
  const pr = await get("pulls/" + matches[0].number);
  if (pr.head.sha === run.head_sha && pr.head.repo?.id === run.head_repository.id && pr.head.ref === run.head_branch) return pr;
}

async function collect(get, source, pr) {
  // Only compare the latest run of each workflow on this branch and revision.
  const { workflow_runs } = await get("actions/runs", { event: "pull_request", head_sha: pr.head.sha, per_page: 100 });
  const pair = workflows.map(path => workflow_runs.filter(r =>
    r.path === path && r.event === "pull_request" && r.head_sha === pr.head.sha &&
    r.head_repository?.id === pr.head.repo.id && r.head_branch === pr.head.ref &&
    (!r.pull_requests?.length || r.pull_requests.some(p => p.number === pr.number)))
    .sort((a,b) => b.id - a.id)[0]);
  if (!pair.some(r => r?.id === source.id)) return;
  const [ci, desktop] = await Promise.all(pair.map(async run => {
    if (run?.status !== "completed") return null;
    const { jobs } = await get("actions/runs/" + run.id + "/jobs", { filter: "latest", per_page: 100 });
    return { ...run, jobs };
  }));
  const measured = measure(ci, desktop);
  if (measured.pr && measured.pr !== pr.number) throw Error("PR receipt mismatch");
  // The two step names alone cannot prove that the claimed candidate belongs to this PR.
  if (measured.tested && measured.head === pr.head.sha && measured.tested !== pr.head.sha) {
    const candidate = await get("git/commits/" + measured.tested).catch(error => {
      if (error.status !== 404) throw error;
    });
    if (candidate?.parents?.map(p => p.sha).join(" ") !== measured.base + " " + pr.head.sha) {
      Object.assign(measured, { signal: "incomplete", reason: "Candidate parents disagree with PR evidence" });
    }
  } else if (measured.signal === "pass") {
    Object.assign(measured, { signal: "incomplete", reason: "Missing merge candidate" });
  }
  return { ...measured, repo: pr.base.repo.full_name, pr: pr.number, branch: pr.head.ref,
    head: pr.head.sha, changed: pr.changed_files, ciId: pair[0]?.id, ciAttempt: pair[0]?.run_attempt,
    desktopId: pair[1]?.id, desktopAttempt: pair[1]?.run_attempt };
}

export async function track(request, runId) {
  if (!id(runId)) throw Error("Invalid run ID");
  const get = (path, params) => request("GET", path, params);
  const run = await get("actions/runs/" + runId);
  if (run.event !== "pull_request" || run.status !== "completed" || !workflows.includes(run.path)) {
    return "Ignored non-PR or unrelated workflow.";
  }
  const pr = await resolvePR(get, run);
  if (!pr) return "Skipped stale or ambiguous PR revision.";
  const row = await collect(get, run, pr);
  if (!row) return "Superseded run.";
  const path = "issues/" + pr.number + "/comments";
  const comments = await pageAll(get, path);
  const own = comments.find(c => c.user.login === "github-actions[bot]" && c.body?.startsWith(tag));
  const issue = await get(ledger);
  const body = updateLedger(issue.body, row);
  if (!body || (await get("pulls/" + pr.number)).head.sha !== row.head) return "Ignored obsolete result.";
  const report = renderReport(row);
  const comment = tag + "\n" + report;
  if (body !== issue.body) await request("PATCH", ledger, { body });
  if (!own) await request("POST", path, { body: comment });
  else if (own.body !== comment) await request("PATCH", "issues/comments/" + own.id, { body: comment });
  return report;
}
