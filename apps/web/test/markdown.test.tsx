import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "./fixtures/render";
import { ResearchMarkdown } from "../src/components/Markdown";

test("research prose renders structured paragraphs and GFM tables as accessible text", () => {
  const html = renderToStaticMarkup(<ResearchMarkdown text={"## 观察\n\n**尚待核验**\n\n| 指标 | 值 |\n| --- | --- |\n| 回撤 | 7.2% |"} />);
  expect(html).toContain("<h2>观察</h2>");
  expect(html).toContain("<strong>尚待核验</strong>");
  expect(html).toContain("<table>");
  expect(html).toContain("7.2%");
  expect(html).toContain('aria-label="数据表格"');
});

test("untrusted answers cannot execute HTML, script links or silently request remote images", () => {
  const html = renderToStaticMarkup(<ResearchMarkdown text={'<script>alert(1)</script>\n\n[bad](javascript:alert%281%29)\n\n![private](https://example.com/tracker)\n\n[来源](https://example.com/source)'} />);
  expect(html).not.toContain("<script");
  expect(html).not.toContain("<img");
  expect(html).not.toContain('href="javascript:');
  expect(html).toContain('href="https://example.com/source"');
  expect(html).toContain('rel="noopener noreferrer"');
});

test("streamed GFM matches a full render at arbitrary boundaries and after edits", async () => {
  const { parseHTML } = await import("linkedom");
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const { window, document } = parseHTML("<html><body><main></main><aside></aside></body></html>");
  const prior = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  const live = document.querySelector("main")!, full = document.querySelector("aside")!;
  const stream = createRoot(live), canonical = createRoot(full);
  const compare = (text: string, streaming = true) => {
    flushSync(() => {
      stream.render(<ResearchMarkdown text={text} streaming={streaming} />);
      canonical.render(<ResearchMarkdown text={text} />);
    });
    expect(live.innerHTML, text).toBe(full.innerHTML);
    expect(live.querySelector("script,img,a[href^='javascript:']")).toBeNull();
  };
  try {
    const section = "### 观察\n\n**价格**与量能 👩🏾‍💻。\n\n- 区间\n- 来源\n\n| 指标 | 值 |\n|---|---:|\n| 成交 | 10 |\n\n";
    const samples = [
      section + "最新进展\n\n另一个段落。\n\n换行  \n第二行",
      "开始\n\n看起来像标题\n---\n\n1. one\n\n2. two\n\n   continuation\n\n> quote\n> - nested",
      "甲\n\n乙\n\n| Col | Value |\n| --- | --- |\n| 甲 | 1 |\n| 乙 | 2 |\n\n新一段",
      "Alpha\n\nBeta\n\n[来源][id] [本节](#section) [坏链接](javascript:alert%281%29)\n\n[id]: https://example.com",
      "Unicode 🏔️\n\n👨‍👦\n\n![private](https://example.com/image)\n\n<script>bad()</script>",
      "one\n\ntwo\n\n脚注[^1]\n\n[^1]: 来源",
      "开头\n\n中间\n\n标题\n────────────────────\nA    B\n\n```text\n────────────────────\n```",
      "a\n\nb\n\n~~~js\n# not a heading\n\n- not a list\n~~~\n\nend",
    ];
    let seed = 1066;
    for (const sample of samples) {
      for (let offset = 0; offset < sample.length;) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        offset += 1 + seed % 11;
        compare(sample.slice(0, offset));
      }
      compare(sample, false);
    }
    const long = section.repeat(40);
    compare(long + "当前");
    compare(long + "当前进展");
    const table = live.querySelector("table")!;
    expect(table.closest("[role=region]")?.getAttribute("tabindex")).toBe("0");
    compare(long + "当前进展 👋");
    expect(live.querySelector("table")).toBe(table);
    compare(long.replace("价格", "调整价") + "已纠正");
    expect(live.querySelector("table")).not.toBe(table);
    compare(long.replace("价格", "[REDACTED]") + "已脱敏");
    compare("新的会话\n\n新的回答");
    compare("新的会话\n\n新的回答继续");
    compare("新的会话\n\n新的回答继续\n\n已停止", false);
  } finally {
    stream.unmount(); canonical.unmount();
    await new Promise<void>(done => setImmediate(done)); // Flush React’s queued post-commit work before removing the DOM.
    if (prior) Object.defineProperty(globalThis, "window", prior);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
