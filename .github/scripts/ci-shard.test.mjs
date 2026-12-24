import { strict as assert } from "node:assert";
import { test } from "node:test";
import { compareLogs } from "./ci-shard.mjs";

function log(files, tests = files.length) {
  return ["bun test v1.3.14", ...files.map(path => path + ":"),
    ...Array.from({ length: tests }, () => "(pass) example [3.53ms]"), `Ran ${tests} tests across ${files.length} files.`, ""].join("\n");
}

const files = ["src/storage/test/resource-leases.test.ts", "apps/tui/test/stream_think_test.ts", "tests/app/new.spec.ts"];
const baseline = log(files);
const shards = files.map(file => log([file]));

test("compares the root suite across Actions, Windows and local output", () => {
  const release = shards[0] + baseline + log(["test/web.test.tsx"]);
  const windows = shards[1].replaceAll("/", "\\").replace("apps", "\x1b[31m::group::apps")
    .replace(/^/gm, "2026-12-24T07:52:55.3432887Z ").replaceAll("\n", "\r\n");
  assert.deepEqual(compareLogs(release, shards[0], windows, shards[2]), { files: 3, tests: 3, shards: [1, 1, 1] });
});

test("rejects overlapping shards, missing files, truncated logs and changed totals", () => {
  for (const change of [shards[2].replace("example", "replacement"), shards[2].replace("(pass)", "(skip)")]) {
    assert.throws(() => compareLogs(baseline, shards[0], shards[1], change), /Different test/);
  }
  assert.throws(() => compareLogs(baseline, shards[0], shards[1], shards[1]), /Duplicate or unexpected/);
  assert.throws(() => compareLogs(baseline, ...shards.slice(1)), /Missing files/);
  assert.throws(() => compareLogs(baseline, ...shards, "bun test v1.3.14"), /complete root/);
  assert.throws(() => compareLogs(baseline, shards[0], shards[1], log([files[2]], 2)), /Expected 3 tests/);
});
