import { useEffect, useRef, useState } from "react";
import type { WorkspaceSummary } from "../client/contract";
import { useText } from "../i18n";
import { WatchlistDialog, type WatchlistControls } from "./Watchlist";
import { Dialog, Icon } from "./UI";

export function SessionActions({ watchlist, session, name, pinned, onPin, onOpen, open, onArchive, onDelete }: {
  watchlist?: WatchlistControls;
  session: WorkspaceSummary;
  name: string;
  pinned: boolean;
  open: boolean;
  onPin(): void;
  onOpen(open: boolean): void;
  onArchive?(target: WorkspaceSummary, archived: boolean): Promise<void>;
  onDelete?(target: WorkspaceSummary): Promise<void>;
}) {
  const t = useText();
  const trigger = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const [confirm, setConfirm] = useState<WorkspaceSummary | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = session.state === "running" || session.revision === undefined || pending;
  const close = () => { onOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    group.current?.querySelector("button")?.focus();
    group.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const apply = async (action: () => Promise<void>) => {
    const button = trigger.current;
    const fallback = button?.closest(".projects")?.querySelector<HTMLButtonElement>('.session-tabs button[aria-pressed="true"]');
    setPending(true);
    setError("");
    try {
      await action();
      setConfirm(null);
      close();
      requestAnimationFrame(() => { if (!button?.isConnected) fallback?.focus(); });
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setPending(false); }
  };
  const label = t("会话操作") + " · " + name;
  return <>
    <button ref={trigger} className="icon-button session-menu-toggle" type="button" title={label} aria-label={label}
      aria-expanded={open} onClick={() => { if (open) close(); else { setError(""); onOpen(true); } }}>
      <Icon name="ellipsis" />
    </button>
    {open && <div ref={group} className="session-menu" role="group" aria-label={label} onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(); }
    }}>
      <button type="button" onClick={() => { onPin(); close(); }}>{pinned ? t("取消置顶") : t("置顶")}</button>
      {watchlist && <button type="button" disabled={busy} onClick={() => { close(); setAdding(true); }}>{t("加入自选")}</button>}
      {onArchive && <button type="button" disabled={busy} onClick={() => void apply(() => onArchive(session, !session.archivedAt))}>
        {session.archivedAt ? t("恢复会话") : t("归档会话")}
      </button>}
      {onDelete && <button type="button" className="danger-action" disabled={busy} onClick={() => { setError(""); setConfirm(session); }}>{t("删除会话")}…</button>}
      {!confirm && error && <p role="alert">{t(error)}</p>}
    </div>}
    {adding && watchlist && <WatchlistDialog list={watchlist} session={session} onClose={() => setAdding(false)} />}
    {confirm && onDelete && <Dialog title={t("确认删除会话")} onClose={() => { if (!pending) setConfirm(null); }}>
      <div className="settings-main">
        <p>{t("确认删除“")}{name}{t("”？会话记录将从工作区移除。")}</p>
        {error && <p role="alert">{t(error)}</p>}
        <div className="session-confirm-actions">
          <button type="button" className="action" autoFocus disabled={pending} onClick={() => setConfirm(null)}>{t("取消")}</button>
          <button type="button" className="action danger-action" disabled={pending} onClick={() => void apply(() => onDelete(confirm))}>{t("删除会话")}</button>
        </div>
      </div>
    </Dialog>}
  </>;
}
