import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "./fixtures/render";
import { ResearchMarkdown } from "../src/components/Markdown";
import { turnText, type Turn } from "../src/client/contract";

test("existing terminal-formatted answers preserve rows instead of collapsing them into a paragraph", () => {
  const text = "工具-根因对照\n────────────────────────\nsearch_symbols     tushare 无token     不可用\nfetch_snapshot     akshare 不可用      不可用";
  const html = renderToStaticMarkup(<ResearchMarkdown text={text} />);
  // HTML paragraphs collapse the newline and alignment spaces seen in the reported answer.
  expect(html).toContain("<pre");
  expect(html).toContain("search_symbols     tushare 无token     不可用\n"); expect(html).toContain("fetch_snapshot");
});

test("legacy reading decorations retain exact text including CRLF, blank runs and escaped markup", async () => {
  const { parseHTML } = await import("linkedom");
  const text = "来源与日期\r\n\r\n\r\n行情摘要\r\n────────────────────────\r\nA    0.00 CNY    —\r\nB    80.00 USD    跨窗口\r\n\r\n<script>不可执行</script>";
  const document = parseHTML(renderToStaticMarkup(<ResearchMarkdown text={text} />)).document;
  expect(document.querySelector("pre")!.textContent).toBe(text);
  expect(document.querySelector(".legacy-heading")!.textContent).toBe("行情摘要\r\n");
  expect(document.querySelector(".legacy-gap")!.textContent).toBe("\r\n\r\n\r\n");
  expect(document.querySelector("script")).toBeNull();
});

test("Markdown fenced examples keep their semantic rendering even when they contain terminal separators", () => {
  const text = "## 示例\n\n```text\n工具\n────────────────────────\nfirst    row\nsecond   row\n```";
  const html = renderToStaticMarkup(<ResearchMarkdown text={text} />);
  expect(html).toContain("<h2>示例</h2>"); expect(html).toContain('<code class="language-text">');
});

test("legacy display escapes HTML without modifying the original answer text", () => {
  const text = "原始输出\n────────────────────────\n<script>unsafe()</script>\nrow    value";
  const html = renderToStaticMarkup(<ResearchMarkdown text={text} />);
  expect(html).not.toContain("<script>"); expect(html).toContain("&lt;script&gt;");
  expect(text).toContain("<script>unsafe()</script>");
});

test("the same synthetic observations retain object, date, units and missing-value meaning in both formats", async () => {
  const { parseHTML } = await import("linkedom");
  const rows = [
    ["假设标的 A", "2026-10-23", "0.00 CNY", "—"],
    ["假设标的 B", "2026-10-22", "80.00 USD", "窗口不同，不能直接比较"],
  ];
  const terminal = "对象    数据日期    结果    限制\n────────────────────────\n" + rows.map(row => row.join("    ")).join("\n");
  const markdown = "| 对象 | 数据日期 | 结果 | 限制 |\n| --- | --- | --- | --- |\n" + rows.map(row => "| " + row.join(" | ") + " |").join("\n");
  const legacy = parseHTML(renderToStaticMarkup(<ResearchMarkdown text={terminal} />)).document;
  expect(legacy.querySelector("pre")?.textContent).toBe(terminal);
  const web = parseHTML(renderToStaticMarkup(<ResearchMarkdown text={markdown} />)).document;
  const actual = [...web.querySelectorAll("tbody tr")].map(row => [...row.querySelectorAll("td")].map(cell => cell.textContent));
  expect(actual).toEqual(rows);
});

test("copy preserves source bytes around GenUI while terminal separators and fenced content keep their meaning", () => {
  const literal = "摘要 👋\r\n────────────────\r\n元    1.00\r\n\r\n";
  const fenced = "~~~text\nA\n────────────────\nB\n~~~";
  const turn: Turn = { id: "answer", role: "assistant", state: "running", at: "2026-01-01", blocks: [
    { id: "m0", type: "markdown", revision: 1, text: literal },
    { id: "g", type: "genui", revision: 2, toolCallId: "market" },
    { id: "m1", type: "markdown", revision: 3, text: fenced },
  ], activity: [{ id: "market", name: "fetch_bars", state: "completed", marketCard: { kind: "unavailable", label: "history" } }] };
  for (const block of turn.blocks) if (block.type === "markdown") {
    const full = renderToStaticMarkup(<ResearchMarkdown text={block.text} />);
    expect(renderToStaticMarkup(<ResearchMarkdown text={block.text} streaming />)).toBe(full);
    expect(full).toContain(block.id === "m0" ? "legacy-answer" : "language-text");
  }
  expect(turnText(turn)).toBe(literal + fenced);
});
