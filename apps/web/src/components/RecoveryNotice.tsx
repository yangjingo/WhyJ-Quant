import { useState } from "react";
import type { SessionSnapshot } from "../client/contract";
import { useText } from "../i18n";
import type { ViewState } from "../state/workbench-store";

export interface RecoveryProps {
  snapshot: SessionSnapshot;
  pending: ViewState["recoveryPending"];
  error: string | null;
  onReload(): void;
  onReview?: () => Promise<boolean>;
  onContinue?: () => void;
}

export function RecoveryNotice({ snapshot, pending, error, onReload, onReview, onContinue, disabled, focusDraft }: RecoveryProps & {
  disabled: boolean; focusDraft(): void;
}) {
  const t = useText();
  const [later, setLater] = useState(false);
  const { state, recovery } = snapshot;
  const review = recovery?.acknowledgementRequired;
  const resume = !review && onContinue && snapshot.identity.runId && ["cancelled", "failed", "interrupted"].includes(state);
  if (!review && !resume && state !== "interrupted") return null;
  const collapsed = review && later;
  const heading = state === "interrupted" ? t("上次研究意外中断") : !review ? t("这次研究尚未完成")
    : state === "cancelled" ? t("研究已请求停止，工具结果待核对") : t("工具结果待核对");
  return <section className="recovery-notice" aria-label={t("研究恢复")}>
    <div id="recovery-detail" hidden={collapsed}>
      <strong role="status">{heading}</strong>
      {review ? <p>{recovery.unconfirmedTools > 0
        ? t("{0} 次工具调用的结果待核对，请核对后再继续提问。", [recovery.unconfirmedTools])
        : t("执行记录不完整，无法确认工具是否运行，请核对后再继续提问。")} {onReview
        ? t("确认不会发送草稿或重跑任务。") : t("当前服务不支持恢复确认。")}</p>
        : !error && !disabled && <p>{state === "interrupted" && t("可以继续提问，或新建研究。")} {resume && t("继续前会检查能否安全恢复，不会发送草稿。")}</p>}
      {error && <p role="alert">{t(error)}</p>}
    </div>
    <div className="recovery-actions">
      {error && !collapsed && <button type="button" className="text-action" onClick={onReload}>{t("重新读取")}</button>}
      {!collapsed && (review || resume) && <button type="button" className="action" aria-describedby="recovery-detail"
        disabled={disabled || !!pending || (review && !onReview)}
        onMouseDown={event => { if (event.detail > 1) event.preventDefault(); }}
        onClick={event => {
          // A second click on the newly offered Continue action must not start a run.
          if (event.detail > 1) return;
          if (review) void onReview?.().then(confirmed => { if (confirmed) focusDraft(); });
          else onContinue?.();
        }}>{pending ? t("正在等待服务确认…") : review ? t("我已核对") : t("继续未完成的研究")}</button>}
      {review && <button type="button" className="text-action" aria-expanded={!later} aria-controls="recovery-detail"
        disabled={!!pending} onClick={() => setLater(!later)}>{later ? t("待核对 · 展开") : t("稍后核对")}</button>}
    </div>
  </section>;
}
