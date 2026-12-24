import { expect, test } from "bun:test";
import type { Turn } from "../src/client/contract";
import { createElement } from "react";
import { renderToStaticMarkup } from "./fixtures/render";
import { elapsedLabel, RunStatus } from "../src/components/RunStatus";

const status = (turn: Turn) => renderToStaticMarkup(createElement(RunStatus, { turn }));
const turn: Turn = { id: "run", role: "assistant", state: "running", blocks: [], at: "2026-10-26T09:00:00Z" };
test("waiting is honest without reasoning events, and actual running tools override a text phase", () => {
  expect(status(turn)).toContain("等待模型响应");
  expect(status({ ...turn, phase: "thinking" })).toContain("思考中");
  expect(status({ ...turn, phase: "answering", activity: [{ id: "t", name: "calculator", state: "running" }] })).toContain("正在调用工具");
  expect(status({ ...turn, state: "cancelled", phase: "thinking" })).toContain("已停止");
  expect(status({ ...turn, state: "needs_input" })).toContain("等待补充信息");
});
test("elapsed time advances only for running work and freezes at the recorded end", () => {
  const end = Date.parse(turn.at) + 65000;
  expect(elapsedLabel(turn, end)).toBe("1 分 5 秒");
  expect(elapsedLabel({ ...turn, state: "settled", endedAt: new Date(end).toISOString() }, end + 60000)).toBe("1 分 5 秒");
  expect(elapsedLabel({ ...turn, state: "cancelled" }, end)).toBeNull();
  expect(elapsedLabel({ ...turn, state: "needs_input", endedAt: new Date(end).toISOString() }, end + 60000)).toBe("1 分 5 秒");
});
