import { displaySessionName, useText } from "../i18n";
import { useState } from "react";
import type { Preferences, WorkspaceSummary } from "../client/contract";
import type { DialogPage } from "./Settings";
import { Icon, IconButton } from "./UI";
import { runLabels } from "../presentation";

export function Header(props: { title: string; code: string; desktop: boolean; sidebar: boolean; overview: boolean; onSidebar(): void; onNew(): void; onSettings(): void; onOverview(): void }) {
  const t = useText();
  const sidebarLabel = props.sidebar ? t("收起会话侧栏") : t("展开会话侧栏");
  return <header className="topbar">
    {!props.desktop && <div className="brand"><img alt="WhyJ Quant" src="assets/logo-mark.svg" /><span aria-hidden="true">WhyJ Quant</span></div>}
    <button id="projectSwitch" className="switch" type="button" aria-label={sidebarLabel + " · " + props.title}
      aria-expanded={props.sidebar} aria-controls={props.sidebar ? "projects" : undefined} onClick={props.onSidebar} title={sidebarLabel}>
      <Icon name="panel-left" /><span className="project-name" title={props.title}>{props.title}</span>{props.code && <span className="project-code">{props.code}</span>}
    </button>
    <div className="top-actions">
      <IconButton name="square-pen" label={t("新建会话")} onClick={props.onNew} />
      <IconButton name="settings-2" label={t("界面设置")} onClick={props.onSettings} />
      <IconButton name="chart-no-axes-combined" label={t("行情概览")} expanded={props.overview} controls="overview" onClick={props.onOverview} />
    </div>
  </header>;
}
export function Sessions(props: { sessions: readonly WorkspaceSummary[]; active: string; onSelect(id: string): void; onNew(): void; onClose(): void }) {
  const t = useText();
  const [search, setSearch] = useState("");
  const [pinned, setPinned] = useState<string[]>([]);
  const query = search.trim().toLowerCase();
  const sessions = props.sessions.filter(s => displaySessionName(s, t).toLowerCase().includes(query) || s.name.toLowerCase().includes(query) || s.code.toLowerCase().includes(query))
    .sort((a, b) => Number(pinned.includes(b.sessionId)) - Number(pinned.includes(a.sessionId)));
  return <aside id="projects" className="projects" aria-label={t("研究会话列表")} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); props.onClose(); }
  }}>
    <div className="projects-header">
      <div className="section-label"><strong>{t("研究会话")}</strong><div className="projects-actions">
        <IconButton name="square-pen" label={t("新建研究")} onClick={props.onNew} />
        <IconButton name="x" label={t("收起会话")} onClick={props.onClose} />
      </div></div>
      <input className="session-search" aria-label={t("搜索会话")} placeholder={t("搜索会话")} value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {sessions.map(session => {
      const isActive = session.sessionId === props.active;
      const isPinned = pinned.includes(session.sessionId);
      const name = displaySessionName(session, t);
      const pinLabel = (isPinned ? t("取消置顶 ") : t("置顶 ")) + name;
      return <div className={"session-row " + (isActive ? "active" : "")} key={session.sessionId}>
        <button className="session-select" type="button" onClick={() => props.onSelect(session.sessionId)} aria-current={isActive ? "true" : undefined}>
          <strong title={name}>{name}</strong><small>{session.code && session.code + " · "}{t(runLabels[session.state])}</small>
        </button>
        <button className="icon-button pin" type="button" aria-label={pinLabel} title={pinLabel} aria-pressed={isPinned}
          onClick={() => setPinned(previous => isPinned ? previous.filter(id => id !== session.sessionId) : [...previous, session.sessionId])}>
          <Icon name="pin" />
        </button>
      </div>;
    })}
    {!sessions.length && <p className="empty-state" role="status">{props.sessions.length ? t("没有匹配的会话。试试名称或证券代码。") : t("还没有会话。新建研究以开始。")}</p>}
  </aside>;
}
export function Footer({ preferences, mode, onOpen }: { preferences: Preferences; mode: string; onOpen(page: DialogPage, focusPortfolio?: boolean): void }) {
  const t = useText();
  return <footer className="status"><button className="status-model" onClick={() => onOpen("model")} title={preferences.model || t("模型未连接")}><Icon name="settings-2" /><span>{preferences.model || t("模型未连接")}</span></button>
    <button className="status-source" onClick={() => onOpen("source")}>{mode === "host" && preferences.researchSource ? t("研究源：") + (preferences.researchSources?.find(item => item.id === preferences.researchSource)?.label ?? preferences.researchSource) : t("数据源未连接")}</button>
    <button id="statusText" className="status-portfolio" onClick={() => onOpen("source", true)}>{preferences.portfolio || t("选择投资组合")}</button></footer>;
}
