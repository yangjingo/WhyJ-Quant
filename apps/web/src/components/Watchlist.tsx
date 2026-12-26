import { useState } from "react";
import type { WatchlistEdit, WatchlistReceipt, WatchlistSummary, WorkspaceSummary } from "../client/contract";
import { displaySessionName, useText } from "../i18n";
import { Dialog } from "./UI";

export function watchlistControls(list: WatchlistSummary | undefined, workspaceId: string | undefined,
  edit: (input: WatchlistEdit) => Promise<WatchlistReceipt>, onView: () => void) {
  if (!list || !workspaceId) return;
  const label = (id: string) => {
    const name = list.groups.find(group => group.id === id)?.name;
    if (!name) return id;
    return list.groups.some(group => group.name === name && group.id !== id) ? name + " · " + id : name;
  };
  return { ...list, label, active: label(list.activeId), onView,
    select: (groupId: string, revision = list.revision) => edit({ action: "select", workspaceId, groupId, revision }),
    add: (groupId: string, source: WorkspaceSummary, codes: string[]) => edit({ action: "add", workspaceId: source.workspaceId,
      sessionId: source.sessionId, expectedRevision: source.revision!, codes, groupId, revision: list.revision }) };
}
export type WatchlistControls = NonNullable<ReturnType<typeof watchlistControls>>;

export function GroupPicker({ list, value, disabled, onChange }: {
  list: WatchlistControls; value: string; disabled: boolean; onChange(id: string): void;
}) {
  const t = useText();
  return <label className="field-row">{t("观察组")}<select value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    {list.groups.map(({ id }) => <option key={id} value={id}>{list.label(id)}</option>)}
  </select></label>;
}

export function WatchlistDialog({ list, session, onClose }: { list: WatchlistControls; session?: WorkspaceSummary; onClose(): void }) {
  const t = useText();
  const items = session?.instruments ?? [];
  const [destination, setDestination] = useState(() => ({ id: list.activeId, revision: list.revision, name: list.active }));
  const [codes, setCodes] = useState(() => items.length === 1 ? [items[0]!.code] : []);
  const [receipt, setReceipt] = useState<WatchlistReceipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choose = (id: string) => {
    setError(""); setReceipt(undefined);
    setDestination({ id, revision: list.revision, name: list.label(id) });
  };
  const outdated = (receipt?.revision ?? destination.revision) !== list.revision;
  const confirm = async () => {
    setBusy(true); setError("");
    try {
      if (session && !receipt) setReceipt(await list.add(destination.id, session, codes));
      else {
        await list.select(destination.id, receipt?.revision ?? destination.revision);
        onClose(); list.onView();
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : t("操作未完成，请重试。")); }
    finally { setBusy(false); }
  };
  const label = (code: string) => [items.find(item => item.code === code)?.name, code].filter(Boolean).join(" · ");
  return <Dialog title={session ? t("加入自选") : t("选择观察组")} className="watchlist-dialog" onClose={() => { if (!busy) onClose(); }}>
    <div className="settings-main">
      {session && <strong>{displaySessionName(session, t)}</strong>}
      {session && !items.length ? <p role="status">{t("这条会话还没有已核实的标的。请先查询完整证券代码或基金档案。")}</p> : <>
        {receipt ? <div role="status">{codes.map(code => <p key={code}>{receipt.added.includes(code)
          ? t("{0} 已加入「{1}」。", [label(code), destination.name]) : t("{0} 已在「{1}」中。", [label(code), destination.name])}</p>)}</div> : <>
          {items.map(({ code, kind }) => <label className="watchlist-item" key={code}>
            <input type="checkbox" checked={codes.includes(code)} disabled={busy} onChange={event => setCodes(event.target.checked
              ? [...codes, code] : codes.filter(value => value !== code))} /><span>{label(code)} · {t(kind === "fund" ? "基金" : "证券")}</span>
          </label>)}
          {!outdated && <GroupPicker list={list} value={destination.id} disabled={busy} onChange={choose} />}
        </>}
        <p className="supporting">{session ? t("仅保存到本机观察组，不会自动监控或发送提醒。") : t("在会话菜单中选择「加入自选」，即可保存研究过的标的。")}</p>
        {error && <p role="alert">{t(error)}</p>}
        {!busy && outdated && !error && <p role="alert">{t("观察组已变化，请重新核对分组后再操作。")}</p>}
        <div className="session-confirm-actions">
          <button className="action" disabled={busy} onClick={onClose}>{receipt ? t("完成") : t("取消")}</button>
          {outdated && !busy ? <button className="action" onClick={() => choose(list.activeId)}>{t("重新选择")}</button> :
            <button className="action primary" disabled={busy || !!session && !codes.length} onClick={() => void confirm()}>
              {busy ? t("正在保存…") : session && !receipt ? t("加入自选") : t("查看自选")}
            </button>}
        </div>
      </>}
    </div>
  </Dialog>;
}
