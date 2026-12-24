import { useText } from "../i18n";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Fragment, memo, useLayoutEffect, useRef } from "react";
import type { Root } from "mdast";

const terminalRule = /^[ \t]*[─━═]{8,}[ \t]*$/;

/** Decorate explicit terminal separators only; retain every original character. */
function legacyContent(text: string) {
  return text.split(/(\r?\n(?:[ \t]*\r?\n)+)/).map((block, index) => {
    if (/^\r?\n(?:[ \t]*\r?\n)+$/.test(block)) return <span className="legacy-gap" key={index}>{block}</span>;
    const lines = block.split(/(?<=\n)/);
    return lines.map((line, row) => <span key={`${index}:${row}`} className={terminalRule.test(line.trimEnd()) ? "legacy-rule" : terminalRule.test((lines[row + 1] ?? "").trimEnd()) ? "legacy-heading" : undefined}>{line}</span>);
  });
}

/** Model prose cannot enable HTML or automatically load external images. */
const MarkdownPart = memo(function MarkdownPart({ text, inspect }: { text: string; inspect?: (tree: Root) => void }) {
  const t = useText();
  return <Markdown skipHtml remarkPlugins={inspect ? [remarkGfm, () => inspect] : [remarkGfm]} urlTransform={url => /^(https?:\/\/|#)/i.test(url) ? url : ""} components={{
    a: ({ children, href }) => href ? <a href={href} target={href.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
    img: ({ alt }) => <span className="inline-note">{t("图片引用：")}{alt || t("未提供说明")}{t("（未自动加载）")}</span>,
    table: ({ children }) => <div className="table-scroll" role="region" aria-label={t("数据表格")} tabIndex={0}><table>{children}</table></div>,
  }}>{text}</Markdown>;
});

/** Only seal a parser-confirmed root paragraph or table followed by a blank
 * line and a separate open paragraph. Lists and setext headings can regroup. */
function StreamingMarkdown({ text }: { text: string }) {
  const committed = useRef({ text: "", cuts: [] as number[] });
  const previous = committed.current;
  const cuts = text.startsWith(previous.text) ? previous.cuts : [];
  const next = { text, cuts };
  useLayoutEffect(() => { committed.current = next; });
  const inspect = ({ children }: Root) => {
    const prior = children.at(-2), tail = children.at(-1), start = tail?.position?.start;
    if (tail?.type !== "paragraph" || start?.column !== 1 || !start.offset || (prior?.type !== "paragraph" && prior?.type !== "table")) return;
    const boundary = (cuts.at(-1) ?? 0) + start.offset;
    if (/\r?\n\r?\n$/.test(text.slice(0, boundary))) next.cuts = [...cuts, boundary];
  };
  return [...cuts, text.length].map((end, index) => <Fragment key={index}>
    {index > 0 && "\n"}<MarkdownPart text={text.slice(cuts[index - 1] ?? 0, end)} inspect={index === cuts.length ? inspect : undefined} />
  </Fragment>);
}

export const ResearchMarkdown = memo(function ResearchMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  // Older terminal replies contain whitespace-aligned rows, not Markdown tables.
  // Keep their original bytes visible without interpreting HTML or guessing columns.
  const terminalLayout = /^[ \t]*[─━═]{8,}[ \t]*$/m.test(text);
  const fencedMarkdown = /^[ \t]*(?:`{3,}|~{3,})/m.test(text);
  if (terminalLayout && !fencedMarkdown) return <pre className="legacy-answer">{legacyContent(text)}</pre>;
  // References, footnotes, raw HTML and BOM handling can affect other blocks.
  return streaming && !fencedMarkdown && !/[<\[\uFEFF]/.test(text) && /\r?\n\r?\n/.test(text)
    ? <StreamingMarkdown text={text} /> : <MarkdownPart text={text} />;
});
