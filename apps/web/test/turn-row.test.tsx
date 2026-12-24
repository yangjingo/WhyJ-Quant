import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { TextContext, textFor } from "../src/i18n";
import { markdownBlocks, type Turn } from "../src/client/contract";
import { TurnRows, type TurnActions } from "../src/components/Research";

const identity = { workspaceId: "w", sessionId: "s", runId: "run" }, at = "2026-01-02T00:00:00Z";
const question: Turn = { id: "u", role: "user", state: "settled", at, blocks: markdownBlocks("<b>literal</b>") };
const first = { id: "a", revision: 1, type: "markdown", text: "**before**" } as const;
const middle = { id: "b", revision: 1, type: "genui", toolCallId: "price" } as const;
const last = { id: "c", revision: 1, type: "markdown", text: "after" } as const;
function quote(close: number): Turn["activity"] {
  return [{ id: "price", state: "completed", name: "fetch_snapshot", marketCard: {
    kind: "quote", symbol: "SPY", source: "fixture", origin: "cache", adjustment: "unadjusted",
    rows: [{ date: "2026-01-02", open: 10, high: 20, low: 5, close, volume: 0 }],
  } }];
}

for (const language of ["en", "zh-CN"] as const) test(`mixed live and pinned replies preserve order, disclosure, literal questions, copy and current handlers (${language})`, async () => {
  const t = textFor(language);
  await Promise.all([import("../src/components/Markdown"), import("../src/features/research-market/Cards")]);
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  const clipboard: string[] = [], calls: string[] = [];
  const globals = { window, document, IS_REACT_ACT_ENVIRONMENT: true, navigator: { clipboard: { writeText: async (value: string) => clipboard.push(value) } } };
  const before = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const root = createRoot(document.querySelector("main")!);
  const actions: TurnActions = { open: () => calls.push("old"), changeView() {}, expand() {}, evidence() {} };
  const status = () => {};
  const render = (turn: Turn, handlers?: TurnActions) => act(async () => {
    root.render(<TextContext.Provider value={t}>
      <TurnRows key={handlers ? "live" : "pinned"} snapshot={{ identity, turns: [question, turn] }} actions={handlers} onCopy={status} />
    </TextContext.Provider>);
  });
  const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const answer = () => find(".answer");
  const copy = () => act(async () => find(`.turn-assistant [aria-label="${t("复制回答")}"]`).click());
  try {
    const live: Turn = { id: "t", role: "assistant", state: "running", at, blocks: [first, middle, last], activity: quote(10) };
    await render(live, actions);
    expect(find(".question p").textContent).toBe("<b>literal</b>");
    expect(document.querySelector(".question b")).toBeNull();
    const [a, b, c] = Array.from(answer().children);
    expect(a?.querySelector("strong")?.textContent).toBe("before");
    expect(b?.querySelector(".research-market-quote strong")?.textContent).toBe("10");
    expect(c?.textContent).toBe("after");
    const disclosure = find(".tool-record-details");
    disclosure.setAttribute("open", "");
    const append = { ...live, blocks: [first, middle, { ...last, text: "after!", revision: 2 }] };
    await render(append, actions);
    expect(answer().children[0]).toBe(a);
    expect(answer().children[1]).toBe(b);
    expect(find(".tool-record-details").hasAttribute("open")).toBe(true);
    expect(c?.textContent).toBe("after!");
    const corrected = { ...append, blocks: [first, { ...middle, revision: 2 }, append.blocks[2]!], activity: quote(12) };
    await render(corrected, actions);
    expect(answer().children[0]).toBe(a);
    expect(answer().children[2]).toBe(c);
    expect(find(".answer .research-market-quote strong").textContent).toBe("12");
    await render(corrected, { ...actions, open: (turn, tool) => calls.push("new:" + turn + ":" + tool) });
    find(`.answer [aria-label="${t("在 Canvas 打开")}"]`).click();
    expect(calls).toEqual(["new:t:price"]);
    const finished = { ...corrected, state: "settled" as const };
    await render(finished, actions);
    await copy();
    const content = answer().textContent;
    await render(structuredClone(finished));
    expect(answer().textContent).toBe(content);
    expect(document.querySelector(".research-market-actions")).toBeNull();
    await copy();
    expect(clipboard).toEqual(["**before**after!", "**before**after!"]);
    await render({ ...finished, activity: [] });
    expect(answer().firstElementChild?.textContent).toBe("before");
    expect(answer().lastElementChild?.textContent).toBe("after!");
    expect(document.querySelector(".research-market-card")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis, key, before[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
