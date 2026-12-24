import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

// Read the root Bun suite in a local or Actions log. A release log can also
// include a standalone Windows ACL check and a separate Web suite.
function suite(log) {
  const runs = stripVTControlCharacters(log).replaceAll("\\", "/")
    .replace(/^\d{4}-\d\d-\d\dT\S+Z /gm, "")
    .split(/^bun test v/m).slice(1)
    .map(run => ({
      files: Array.from(run.matchAll(/^(?:::group::|##\[group\])?((?:src|apps\/(?:cli|tui)|tests)\/.+):\r?$/gm), match => match[1]),
      cases: Array.from(run.split(/^\d+ tests? skipped:/m)[0].matchAll(/\((pass|skip)\) (.+)$/gm),
        match => match[1] + " " + match[2].replace(/ \[[\d.]+(?:ms|s)\]$/, "")),
      summary: run.match(/^Ran (\d+) tests? across (\d+) files?\./m),
    }))
    .filter(run => run.files.length);
  if (runs.length > 1 && runs[0].files.length === 1 &&
      runs[0].files[0] === "src/storage/test/resource-leases.test.ts") runs.shift();
  const [{ files, summary, cases } = {}] = runs;
  if (runs.length !== 1 || !summary || files.length !== Number(summary[2])) {
    throw new Error("Expected one complete root Bun test result per log");
  }
  if (cases.length !== Number(summary[1])) throw new Error("Missing test outcomes or unsuccessful suite");
  return { files, tests: Number(summary[1]), cases };
}

export function compareLogs(baseline, ...shards) {
  const reference = suite(baseline);
  const results = shards.map(suite);
  const files = results.flatMap(result => result.files);
  const tests = results.reduce((sum, result) => sum + result.tests, 0);
  const remaining = new Set(reference.files);
  if (remaining.size !== reference.files.length) throw new Error("Duplicate baseline file");
  for (const file of files) {
    if (!remaining.delete(file)) throw new Error(`Duplicate or unexpected file: ${file}`);
  }
  if (remaining.size) throw new Error(`Missing files: ${[...remaining].join(", ")}`);
  if (tests !== reference.tests) throw new Error(`Expected ${reference.tests} tests, found ${tests}`);
  const expected = reference.cases.sort();
  const actual = results.flatMap(result => result.cases).sort();
  const mismatch = expected.findIndex((name, i) => name !== actual[i]);
  if (mismatch >= 0) throw new Error("Different test name or outcome: " + expected[mismatch] + " vs " + actual[mismatch]);
  return { files: files.length, tests, shards: results.map(result => result.files.length) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length !== 4) throw new Error("Usage: node ci-shard.mjs baseline.log shard1.log shard2.log shard3.log");
  console.log(JSON.stringify(compareLogs(...paths.map(path => readFileSync(path, "utf8")))));
}
