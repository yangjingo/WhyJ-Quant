import { useText, chineseText, type Translate } from "../i18n";
import { useEffect, useState } from "react";
import type { Turn } from "../client/contract";
import { runLabels } from "../presentation";

export function runStatusLabel(turn: Turn, t: Translate = chineseText): string {
  if (turn.state !== "running") return t(runLabels[turn.state]);
  if (turn.activity?.some(item => item.state === "running")) return t("正在调用工具");
  if (turn.activity?.some(item => item.state === "preparing")) return t("准备调用工具");
  return ({ waiting: t("等待模型响应"), thinking: t("思考中"), preparing: t("准备调用工具"), tool: t("正在调用工具"), answering: t("正在生成回答") })[turn.phase ?? (turn.text ? "answering" : "waiting")];
}

export function elapsedLabel(turn: Turn, now: number, t: Translate = chineseText): string | null {
  const start = Date.parse(turn.at), end = turn.state === "running" ? now : Date.parse(turn.endedAt ?? "");
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  return seconds < 60 ? t("{0} 秒", [seconds]) : t("{0} 分 {1} 秒", [Math.floor(seconds / 60), seconds % 60]);
}

/** One local clock for the visible running turn; stage changes come only from Host events. */
export function RunStatus({ turn }: { turn: Turn }) {
  const t = useText();
  const [now, setNow] = useState(Date.now);
  const running = turn.state === "running";
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [turn.id, running]);
  const elapsed = elapsedLabel(turn, now, t);
  return <div className={"agent-status" + (running ? " is-running" : "")}>
    <span className="agent-status-mark" aria-hidden="true" />
    <span role="status" className="agent-status-label">{runStatusLabel(turn, t)}</span>
    {elapsed && <small aria-hidden="true">{t("已用 ")}{elapsed}</small>}
  </div>;
}
