import { useRef, useState } from "react";
import { displaySessionName, useText } from "../i18n";
import type { Preferences, SessionInstrument, WorkspaceSummary } from "../client/contract";
import type { DialogPage } from "./Settings";
import { Icon, IconButton } from "./UI";
import { runLabels } from "../presentation";

const instrumentLabel = (value: SessionInstrument) => value.name ? value.name + " · " + value.code : value.code;

export function Header(props: { title: string; code: string; instruments?: readonly SessionInstrument[]; desktop: boolean; sidebar: boolean; overview: boolean; onSidebar(): void; onNew(): void; onSettings(): void; onOverview(): void }) {
  const t = useText();
  const sidebarLabel = props.sidebar ? t("收起会话侧栏") : t("展开会话侧栏");
  const instruments = props.instruments?.map(instrumentLabel).join(", ");
  const label = sidebarLabel + " · " + props.title + (instruments ? " · " + instruments : "");
  return <header className="topbar">
    {!props.desktop && <div className="brand"><img alt="WhyJ Quant" src="assets/logo-mark.svg" /><span aria-hidden="true">WhyJ Quant</span></div>}
    <button id="projectSwitch" className="switch" type="button" aria-label={label}
      aria-expanded={props.sidebar} aria-controls={props.sidebar ? "projects" : undefined} onClick={props.onSidebar} title={instruments ? label : sidebarLabel}>
      <Icon name="notebook" /><span className="project-name" title={props.title}>{props.title}</span>
      {(instruments || props.code) && <span className="project-code" title={instruments}>{instruments || props.code}</span>}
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searchAction = searchOpen ? t("关闭搜索") : t("搜索会话");
  const searchButton = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setSearchOpen(false);
    setSearch("");
    searchButton.current?.focus();
  };
  const [pinned, setPinned] = useState<string[]>([]);
  const query = search.trim().toLowerCase();
  const sessions = props.sessions.filter(s => displaySessionName(s, t).toLowerCase().includes(query) || s.name.toLowerCase().includes(query)
    || s.code.toLowerCase().includes(query) || s.instruments?.some(instrument => instrumentLabel(instrument).toLowerCase().includes(query)))
    .sort((a, b) => Number(pinned.includes(b.sessionId)) - Number(pinned.includes(a.sessionId)));
  return <aside id="projects" className="projects" aria-label={t("研究会话列表")} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (searchOpen) closeSearch();
      else props.onClose();
    }
  }}>
    <div className="projects-header">
      <div className="section-label">
        {searchOpen ? <input id="session-search" className="session-search" aria-label={t("搜索会话")} placeholder={t("搜索会话")}
          autoFocus value={search} onChange={event => setSearch(event.target.value)} /> : <strong>{t("研究会话")}</strong>}
        <div className="projects-actions">
          <button ref={searchButton} type="button" className="icon-button" aria-label={searchAction} title={searchAction}
            aria-expanded={searchOpen} aria-controls={searchOpen ? "session-search" : undefined} onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}>
            <Icon name={searchOpen ? "x" : "search"} />
          </button>
          {!searchOpen && <>
            <IconButton name="square-pen" label={t("新建研究")} onClick={props.onNew} />
            <IconButton name="x" label={t("收起会话")} onClick={props.onClose} />
          </>}
        </div>
      </div>
    </div>
    {sessions.map(session => {
      const isActive = session.sessionId === props.active;
      const isPinned = pinned.includes(session.sessionId);
      const name = displaySessionName(session, t);
      const instruments = session.instruments?.map(instrumentLabel).join(", ") || session.code;
      const pinLabel = (isPinned ? t("取消置顶 ") : t("置顶 ")) + name;
      return <div className={"session-row " + (isActive ? "active" : "")} key={session.sessionId}>
        <button className="session-select" type="button" onClick={() => props.onSelect(session.sessionId)} aria-current={isActive ? "true" : undefined}>
          <strong title={name}>{name}</strong><small title={instruments || undefined}>{instruments && instruments + " · "}{t(runLabels[session.state])}</small>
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
  const model = preferences.model || t("模型未连接");
  const source = mode === "host" && preferences.researchSource
    ? preferences.researchSources?.find(item => item.id === preferences.researchSource)?.label ?? preferences.researchSource
    : "";
  const sourceLabel = source ? t("研究源：") + source : t("数据源未连接");
  const watchlist = preferences.portfolio;
  const watchlistLabel = t("选择观察组") + (watchlist ? " · " + watchlist : "");
  return <footer className="status">
    <button className="status-model" onClick={() => onOpen("model")} title={model}><Icon name="brain-circuit" /><span>{model}</span></button>
    <button className="status-source" onClick={() => onOpen("source")} aria-label={sourceLabel} title={sourceLabel}><Icon name="database" /><span>{source || t("未连接")}</span></button>
    <button id="statusText" className="status-portfolio icon-button" onClick={() => onOpen("source", true)} aria-label={watchlistLabel} title={watchlist || watchlistLabel}><Icon name="bookmark" /></button>
  </footer>;
}
