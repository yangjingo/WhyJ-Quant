import { useText } from "../i18n";
import { memo, useState } from "react";
import type { ToolActivity } from "../client/contract";

/** Plain text only: tool output is untrusted and can contain HTML or instructions. */
export const ToolResult = memo(function ToolResult({ item, inline = false }: { item: ToolActivity; inline?: boolean }) {
  const t = useText();
  const [feedback, setFeedback] = useState("");
  if (!item.result) return <p className="tool-result-missing">{item.state === "running" || item.state === "preparing" ? t("结果尚未返回。") : t("此记录未保存工具原始结果；不会从回答补造证据。")}</p>;
  const result = item.result;
  const content = <>
    <p>{t("返回记录时间：")}<time dateTime={result.capturedAt}>{result.capturedAt}</time>{t(" · 非数据日期")}</p>
    <p>{t("已对已知凭据及常见凭据字段脱敏。工具返回不代表结论已独立核验。")}</p>
    {result.truncated && <p role="note">{t("内容超过 16,000 字符，仅保留前段，不能据此声称结果完整。")}</p>}
    {!!result.omittedBlocks && <p>{t("未展示 ")}{result.omittedBlocks}{t(" 个非文本块。")}</p>}
    {result.text ? <><pre tabIndex={0} aria-label={t("工具返回文本")}>{result.text}</pre><button className="text-action" onClick={() => void navigator.clipboard.writeText(result.text).then(() => setFeedback("已复制当前显示内容"), () => setFeedback("复制失败，请手动选择文本"))}>{t("复制返回内容")}</button></> : <p>{t("工具未返回可展示的文本。")}</p>}
    {feedback && <span role="status">{t(feedback)}</span>}
  </>;
  const label = t("查看工具返回内容") + (result.truncated ? t(" · 已截断") : "");
  return inline ? <div className="tool-result">{content}</div>
    : <details className="tool-result"><summary>{label}</summary>{content}</details>;
});
