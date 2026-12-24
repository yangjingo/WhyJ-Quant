import { useText, chineseText, type Translate } from "../i18n";
import { useEffect, useState } from "react";
import type { RunState, Turn } from "../client/contract";
import { runLabels } from "../presentation";
import { Icon } from "./UI";

const runningPhases = {
  waiting: { label: "等待模型响应", icon: "cpu" },
  thinking: { label: "思考中", icon: "brain-circuit" },
  preparing: { label: "准备调用工具", icon: "clock" },
  tool: { label: "正在调用工具", icon: "wrench" },
  answering: { label: "正在生成回答", icon: "file-text" },
};

const sessionStateIcons: Record<RunState, string> = {
  idle: "clock", running: "activity", settled: "check", needs_input: "info",
  cancelled: "square", failed: "circle-alert", interrupted: "circle-alert",
};

export function SessionRunBadge({ state, loading, hasSessions }: { state?: RunState; loading: boolean; hasSessions: boolean }) {
  const t = useText();
  const label = t(state ? runLabels[state] : loading ? "读取中" : hasSessions ? "会话不可用" : "未连接");
  const icon = state ? sessionStateIcons[state] : loading ? "clock" : "info";
  return <small className="run-badge" data-state={state} role="status" title={label}>
    <Icon name={icon} /><span className="sr-only">{label}</span>
  </small>;
}

function runningPhase(turn: Turn): keyof typeof runningPhases {
  if (turn.activity?.some(item => item.state === "running")) return "tool";
  if (turn.activity?.some(item => item.state === "preparing")) return "preparing";
  return turn.phase ?? (turn.blocks.some(block => block.type === "markdown" && block.text) ? "answering" : "waiting");
}

export function runStatusLabel(turn: Turn, t: Translate = chineseText): string {
  if (turn.state !== "running") return t(runLabels[turn.state]);
  return t(runningPhases[runningPhase(turn)].label);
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
  const phase = running ? runningPhase(turn) : null;
  const icon = phase ? runningPhases[phase].icon : sessionStateIcons[turn.state];
  const toolPhase = phase === "preparing" || phase === "tool";
  const label = runStatusLabel(turn, t);
  return <div className={"agent-status" + (running ? " is-running" : "")} title={toolPhase ? label : undefined}>
    <Icon name={icon} />
    <span role="status" className={toolPhase ? "agent-status-label sr-only" : "agent-status-label"}>{label}</span>
    {elapsed && <small aria-hidden="true">{t("已用 ")}{elapsed}</small>}
  </div>;
}
