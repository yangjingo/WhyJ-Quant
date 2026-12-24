import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Only reviewed input families can opt out of the full release gate.
const rules = [
  ["docs", /^docs\/(?:[\w-]+\/)*[\w-]+\.md$/],
  ["docs", /^docs\/blog\/(?:agentic\/)?images\/[\w-]+\.svg$/],
  ["site", /^site\/public\/(?:(?:styles|download)\.css|(?:favicon|icons|logo-mark)\.svg|workspace-preview\.png)$/],
  ["npm", /^(?:README|CHANGELOG)\.md$/],
  ["web", /^apps\/web\/(?:README\.md|dev\/(?:session-stream-bench|review-host-evidence|review-session-language|review-tsp-daily-evidence)\.mjs|src\/messages\.en\.json)$/],
  ["web", /^apps\/web\/src\/components\/(?:Markdown|Research|ToolHistory|ToolResult|Thinking|UI|ObservationCandleChart|ObservationListRows)\.tsx$/],
  ["web", /^apps\/web\/src\/features\/research-market\/(?:Cards|DailyIndicators|PriceChart)\.tsx$/],
  ["web", /^apps\/web\/src\/(?:styles\/(?:app|terminal\/base)\.css|presentation\.ts)$/],
  ["web", /^apps\/web\/test\/[\w-]+\.test\.(?:tsx?|mjs)$/],
  ["quant", /^src\/quant\/(?:relative-return|test\/[\w-]+\.test)\.ts$/],
];

function full(reason, level = "L3") {
  return { level, docs: true, site: true, web: true, quant: true, npm: true, reasons: [reason] };
}

export function classify(files) {
  if (!Array.isArray(files) || !files.length) return full("No complete change list");
  const plan = { level: "L0", docs: false, site: false, web: false, quant: false, npm: false, reasons: [] };
  let shared;
  for (const file of files) {
    if (typeof file !== "string" || !/^[\w./-]+$/.test(file) || file.split("/").some(s => !s || s === "." || s === "..")) {
      return full("Invalid path");
    }
    const [target] = rules.find(([, pattern]) => pattern.test(file)) ?? [];
    if (target) {
      plan.reasons.push(`${target} matched ${file}`);
      plan[target] = true;
      if (file === "README.md" || file === "apps/web/README.md") plan.docs = true;
      if (target === "docs" && file.startsWith("docs/blog/agentic/")) {
        plan.site = true;
        plan.reasons.push("Check published article manifests against " + file);
      }
    } else if (file.startsWith("src/quant/")) {
      return full(`Unverified quant callers for ${file}`);
    } else if (/^(?:apps\/(?:desktop|cli|tui|web)\/|src\/|notes\/quant\/|LICENSE$)/.test(file)
        && !/(?:\.lockb?|\/package\.json|\/tsconfig\.json|\/python-requirements\.txt)$/.test(file)) {
      shared ??= file;
    } else {
      return full(`Unclassified or global input ${file}`);
    }
  }
  if (shared) return full(`Shared or platform input ${shared}`, "L2");
  if (plan.web || plan.quant || plan.npm) plan.level = "L1";
  return plan;
}

const validSha = value => /^[0-9a-f]{40}$/.test(value);
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function planForEvent(event, base, head, tested) {
  if (event !== "pull_request") return full("Full gate for non-PR events");
  if (!validSha(tested) || tested !== process.env.GITHUB_SHA) return full("Missing or mismatched checkout revision");
  if (!validSha(base) || !validSha(head)) return full("Missing or invalid PR commit");
  try {
    if (git("rev-parse", "--is-shallow-repository").trim() !== "false") return full("Incomplete repository history");
    if (tested !== head && git("show", "-s", "--format=%P", tested).trim() !== `${base} ${head}`) {
      return full("Checkout does not match this PR head or merge candidate");
    }
    const ancestor = git("merge-base", "--all", base, head).trim();
    if (!validSha(ancestor)) return full("Ambiguous merge base");
    // Emit both sides of a rename as a deletion and an addition. Reject symlinks and submodules.
    const fields = git("diff", "--raw", "-z", "--no-renames", "--ignore-submodules=none", ancestor, head, "--").split("\0");
    if (fields.pop() !== "" || fields.length % 2) return full("Incomplete diff");
    const files = [];
    for (let i = 0; i < fields.length; i += 2) {
      if (!/^:(?:100644|000000) (?:100644|000000) [0-9a-f]+ [0-9a-f]+ [AMD]$/.test(fields[i])) {
        return full("Unsupported file mode or change type");
      }
      files.push(fields[i + 1]);
    }
    return classify(files);
  } catch {
    return full("Cannot resolve PR history or read the complete diff");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME, PR_BASE, PR_HEAD, GITHUB_SHA, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  let tested_sha;
  try { tested_sha = git("rev-parse", "--verify", "HEAD").trim(); } catch { tested_sha = "unavailable"; }
  const { reasons, ...plan } = planForEvent(GITHUB_EVENT_NAME, PR_BASE, PR_HEAD, tested_sha);
  const mode = ["L0", "L1"].includes(plan.level) ? "fast" : "full";
  const outputs = Object.entries({ ...plan, mode, tested_sha, version: 1 }).map(([key, value]) => `${key}=${value}\n`).join("");
  if (GITHUB_OUTPUT) {
    appendFileSync(GITHUB_OUTPUT, outputs);
    if (GITHUB_EVENT_NAME === "pull_request" && process.env.PR_NUMBER) {
      const flags = ["docs", "site", "web", "quant", "npm"].map(k => Number(plan[k])).join("");
      const evidence = `PR ${process.env.PR_NUMBER} base ${PR_BASE} head ${PR_HEAD} tested ${tested_sha} level ${plan.level} targets ${flags}`;
      appendFileSync(GITHUB_OUTPUT, "evidence=" + evidence + "\n");
    }
  } else process.stdout.write(outputs);

  const sha = value => validSha(value) ? value : "unavailable";
  const selected = Object.keys(plan).filter(key => plan[key] === true);
  const omitted = Object.keys(plan).filter(key => plan[key] === false);
  const summary = [
    `### CI plan v1 · ${plan.level} (${mode})`,
    `Base \`${sha(PR_BASE)}\` · Head \`${sha(PR_HEAD)}\` · Run \`${sha(GITHUB_SHA)}\``,
    `Checkout \`${sha(tested_sha)}\``,
    `Selected targets: ${selected.join(", ")}.`,
    ...reasons.map(reason => `- ${reason}`),
    mode === "full" ? "No gates omitted." :
      `Shadow mode retains all checks by default. Only reviewed PR paths changed. Proposed omissions are the full gate and unmatched targets (${omitted.join(", ") || "none"}).`,
  ].join("\n") + "\n";
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary);
  else process.stdout.write(summary);
}
