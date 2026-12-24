import { expect, test } from "bun:test";
import { createFixtureTiming } from "./fixture-timing.ts";

test("research phase snapshots keep live time separate from accumulated waits and later cleanup", () => {
  let time = 100;
  const timing = createFixtureTiming(() => time);
  time += 5; timing.mark("terminal-wait");
  expect(timing.snapshot().firstRequestMs).toBeUndefined();
  time += 12; timing.request();
  time += 3; timing.mark("assertions");
  time += 2; timing.mark("terminal-wait");
  time += 9; timing.request();
  const pending = timing.snapshot();
  time += 7; timing.mark("cleanup");
  time += 1;
  expect(pending).toEqual({ phase: "terminal-wait", elapsedMs: 31, currentMs: 9,
    firstRequestMs: 17, lastRequestMs: 31, phaseMs: { "fixture-setup": 5, "terminal-wait": 24, assertions: 2 } });
  expect(timing.snapshot().phaseMs).toEqual({ "fixture-setup": 5, "terminal-wait": 31, assertions: 2, cleanup: 1 });
});
