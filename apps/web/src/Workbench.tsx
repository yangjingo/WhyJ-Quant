import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ArtifactSummary, ToolActivity, Turn, WorkbenchClient } from "./client/contract";
import { isResearchMarketCard } from "../../../src/types/research-market-card";
import type { ChartView } from "./features/research-market/Cards";
import type { DailyIndicatorGroup } from "./features/research-market/DailyIndicators";
import { createWorkbenchStore } from "./state/workbench-store";
import { Composer } from "./components/Composer";
import { Header, Sessions, Footer } from "./components/Chrome";
import { Icon, IconButton } from "./components/UI";
import { Transcript, Overview } from "./components/Research";
import type { DialogPage } from "./components/Settings";
import type { ResearchPage } from "./components/ResearchDialog";
import { SessionRunBadge } from "./components/RunStatus";
import { ThesisDashboard } from "./components/ThesisReview";
import { readClientSettings, writeClientSettings, type ClientSettings } from "./state/client-settings";
import { displaySessionName, TextContext, textFor } from "./i18n";

const Settings = lazy(() => import("./components/Settings").then(module => ({ default: module.Settings })));
const ResearchDialog = lazy(() => import("./components/ResearchDialog").then(module => ({ default: module.ResearchDialog })));
const ReportView = lazy(() => import("./components/ReportView").then(module => ({ default: module.ReportView })));
const ResearchCard = lazy(() => import("./features/research-market/Cards").then(module => ({ default: module.ResearchCard })));
const ExpandedPriceView = lazy(() => import("./features/research-market/Cards").then(module => ({ default: module.ExpandedPriceView })));
const ResearchObservations = lazy(() => import("./features/research-market/Cards").then(module => ({ default: module.ResearchObservations })));
const SessionChartGallery = import.meta.env?.MODE === "session-chart-showcase"
  ? lazy(() => import("./features/research-market/SessionChartGallery"))
  : null;
type CardSelection = { sessionId: string; turnId: string; activityId: string };

/** Browser and Electron mount the same presentation with an entry-supplied client. */
export function Workbench({ client }: { client: WorkbenchClient }) {
  const store = useMemo(() => createWorkbenchStore(client), [client]);
  const view = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => store.connect(), [store]);
  const [sidebar, setSidebar] = useState(false);
  const [overview, setOverview] = useState(() => window.innerWidth > 760);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [canvasSelection, setCanvasSelection] = useState<(CardSelection & { dailyGroup?: DailyIndicatorGroup }) | null>(null);
  const [expandedPrice, setExpandedPrice] = useState<(CardSelection & { trigger: HTMLButtonElement }) | null>(null);
  const [chartViews, setChartViews] = useState<Record<string, ChartView>>({});
  const overviewElement = useRef<HTMLElement>(null);
  const collapsedOverviewScroll = useRef(0);
  const restoreOverviewScroll = useRef(false);
  const [dialog, setDialog] = useState<DialogPage | null>(null);
  const [focusPortfolio, setFocusPortfolio] = useState(false);
  const [focusVersion, setFocusVersion] = useState(false);
  const [research, setResearch] = useState<ResearchPage | null>(null);
  const [report, setReport] = useState<{ sessionId: string; artifact: ArtifactSummary } | null>(null);
  const [positions] = useState(() => new Map<string, number>());
  const [clientSettings, setClientSettings] = useState<ClientSettings>(readClientSettings);
  const t = textFor(clientSettings.language);
  const connectionError = typeof view.error === "string" ? t(view.error) : view.error && t(view.error.message, view.error.values);
  useLayoutEffect(() => { document.documentElement.lang = clientSettings.language; }, [clientSettings.language]);
  const [settingsSaved, setSettingsSaved] = useState(true);
  const updateClientSettings = (next: ClientSettings) => { setClientSettings(next); setSettingsSaved(writeClientSettings(next)); };
  const [operationError, setOperationError] = useState("");
  const session = view.sessions.find(s => s.sessionId === view.selected);
  const sessionName = session ? displaySessionName(session, t) : undefined;
  const snapshot = view.snapshot;
  const running = snapshot?.state === "running";
  const selected = view.selected ?? "";
  const reportOpen = !!report && report.sessionId === selected;
  useEffect(() => { setReport(null); setExpandedPrice(null); }, [selected]);
  const closeReport = () => { setReport(null); requestAnimationFrame(() => document.getElementById("sessionTitle")?.focus()); };

  const openSettings = (page: DialogPage, portfolio = false, version = false) => { setResearch(null); setFocusPortfolio(portfolio); setFocusVersion(version); setDialog(page); };
  const openResearch = (page: ResearchPage) => { setDialog(null); setResearch(page); };
  const focusOverviewAction = (selector: string) => overviewElement.current?.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
  const focusInput = () => requestAnimationFrame(() => {
    const expandedControl = document.querySelector<HTMLElement>(".overview-expanded #overview .overview-size-action");
    (expandedControl ?? document.getElementById("input"))?.focus({ preventScroll: true });
  });
  const closeSidebar = () => { setSidebar(false); document.getElementById("projectSwitch")?.focus(); };
  const closePriceDetails = (restoreFocus = true) => {
    const trigger = expandedPrice?.trigger;
    setExpandedPrice(null);
    if (restoreFocus && trigger) requestAnimationFrame(() => {
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    });
  };
  const canvasTurn = canvasSelection?.sessionId === selected && snapshot?.identity.sessionId === selected
    ? snapshot.turns.find(turn => turn.id === canvasSelection.turnId) : undefined;
  const canvasActivity = canvasTurn?.activity?.find(activity => activity.id === canvasSelection?.activityId);
  const expandedCard = expandedPrice?.sessionId === selected && snapshot?.identity.sessionId === selected
    ? snapshot.turns.find(turn => turn.id === expandedPrice.turnId)?.activity?.find(activity => activity.id === expandedPrice.activityId)?.marketCard
    : undefined;
  const openCard = (turnId: string, activityId: string, dailyGroup?: DailyIndicatorGroup) => {
    setCanvasSelection({ sessionId: selected, turnId, activityId, dailyGroup });
    setSidebar(false);
    setOverview(true);
    if (window.innerWidth <= 760) setOverviewExpanded(true);
    requestAnimationFrame(() => {
      if (overviewElement.current) overviewElement.current.scrollTop = 0;
      focusOverviewAction(".overview-back-action");
    });
  };
  const returnToMarket = () => {
    setCanvasSelection(null);
    requestAnimationFrame(() => {
      if (overviewElement.current) overviewElement.current.scrollTop = 0;
      focusOverviewAction(".overview-size-action");
    });
  };
  const closeOverview = () => {
    if (overviewExpanded) restoreOverviewScroll.current = true;
    setOverviewExpanded(false);
    setOverview(false);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".topbar [aria-controls=overview]")?.focus({ preventScroll: true }));
  };
  const renderMarketCard = (turn: Turn, activity: ToolActivity, pane: "session" | "canvas") => {
    const card = activity.marketCard;
    if (!isResearchMarketCard(card)) return null;
    const key = JSON.stringify([selected, turn.id, activity.id]);
    return <Suspense key={key} fallback={<p className="supporting" role="status">{t("行情卡片加载中…")}</p>}>
      <ResearchCard pane={pane} card={card} view={chartViews[key]}
      dailyGroup={pane === "canvas" ? canvasSelection?.dailyGroup : undefined}
      openDailyGroup={pane === "session" && card.kind === "tsp-daily" ? group => openCard(turn.id, activity.id, group) : undefined}
      changeView={chart => setChartViews(previous => ({ ...previous, [key]: chart }))}
      actions={pane === "session" && card.kind !== "tsp-daily"
        ? <div className="research-market-actions">
          {"rows" in card && <IconButton className="research-expand-action" name="maximize-2" label={t("展开行情")} onClick={event => setExpandedPrice({ sessionId: selected, turnId: turn.id, activityId: activity.id, trigger: event.currentTarget })} />}
          <IconButton name="panel-right-open" label={t("在 Canvas 打开")} controls="overview" onClick={() => openCard(turn.id, activity.id)} />
        </div>
        : undefined} />
    </Suspense>;
  };
  useLayoutEffect(() => {
    if (overview && !overviewExpanded && restoreOverviewScroll.current && overviewElement.current) {
      overviewElement.current.scrollTop = collapsedOverviewScroll.current;
      restoreOverviewScroll.current = false;
    }
  }, [overview, overviewExpanded]);
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 760px)");
    const resize = () => { if (narrow.matches) { if (!overviewExpanded) setOverview(false); setSidebar(false); } };
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, [overviewExpanded]);
  useEffect(() => {
    const stop = (event: KeyboardEvent) => {
      if (running && event.ctrlKey && !event.altKey && !event.metaKey && !event.repeat && !event.isComposing && event.key.toLowerCase() === "g") {
        event.preventDefault(); void store.cancel();
      }
    };
    window.addEventListener("keydown", stop);
    return () => window.removeEventListener("keydown", stop);
  }, [running, store]);
  const command = (name: string) => {
    if (name === "clear") { void store.create().then(focusInput); return true; }
    if (name === "resume") { closePriceDetails(false); if (window.innerWidth <= 760) setOverview(false); setSidebar(true); return true; }
    if (name === "evidence" || name === "artifact") { openResearch(name === "evidence" ? "evidence" : "report"); return true; }
    const pages: Record<string, DialogPage> = { config: "reading", portfolio: "source" };
    if (pages[name]) { openSettings(pages[name]!, name === "portfolio"); return true; }
    return false;
  };
  return <TextContext.Provider value={t}><div id="app" className={"app " + (sidebar ? "sidebar-open " : "") + (overview ? "" : "no-panel ") + (overviewExpanded ? "overview-expanded " : "") + (reportOpen ? "report-open" : "")} style={{ "--answer-font-size": clientSettings.fontSize + "px" } as React.CSSProperties}>
    <Header title={sessionName ?? t("研究工作台")} code={session?.code ?? ""} instruments={session?.instruments} desktop={window.location.protocol === "app:" && window.location.hostname === "desktop"}
      sidebar={sidebar} overview={overview} onSidebar={() => { closePriceDetails(false); if (window.innerWidth <= 760 && !overviewExpanded) setOverview(false); setSidebar(!sidebar); }} onNew={() => { closePriceDetails(false); void store.create().then(focusInput); }}
      onSettings={() => openSettings("reading")} onOverview={() => { closePriceDetails(false); setSidebar(false); if (overviewExpanded) { restoreOverviewScroll.current = true; setOverviewExpanded(false); if (window.innerWidth <= 760) setOverview(false); } else { setOverview(!overview); } }} />
    <div className="workspace">
      {sidebar && <Sessions sessions={view.sessions} active={selected} onSelect={id => void store.select(id).then(() => { if (window.innerWidth <= 760) setSidebar(false); focusInput(); })} onNew={() => void store.create().then(() => { if (window.innerWidth <= 760) setSidebar(false); focusInput(); })} onClose={closeSidebar}
        onArchive={client.archiveSession ? store.archiveSession : undefined} onDelete={client.deleteSession ? store.deleteSession : undefined} />}
      <main className="session-panel" aria-hidden={reportOpen || undefined}>
        <div className="section-label">
          <button id="sessionTitle" title={t("会话设置")} onClick={() => openSettings("session")}><span className="dot">◉</span>{sessionName ?? t("研究会话")}</button>
          <div className="session-actions">
            {snapshot && <IconButton name="file-text" label={t("研究成果")} onClick={() => openResearch("conclusion")} />}
            <SessionRunBadge state={snapshot?.state} loading={view.phase === "loading"} hasSessions={view.sessions.length > 0} />
          </div>
        </div>
        {connectionError && <div role="alert" className="connection-error">{connectionError} <button onClick={() => void store.load()}>{t("重新连接")}</button><button aria-label={t("关闭提示")} onClick={store.clearError}><Icon name="x" /></button></div>}
        {operationError && <div role="alert" className="connection-error">{t(operationError)} <button onClick={() => void store.load()}>{t("重新读取")}</button><button aria-label={t("关闭提示")} onClick={() => setOperationError("")}><Icon name="x" /></button></div>}
        {view.storageWarning && <div role="status" className="connection-error">{t(view.storageWarning)}</div>}
        {(snapshot?.state === "interrupted" || snapshot?.recovery?.acknowledgementRequired) && <div role="status" className="recovery-notice">
          <strong>{snapshot.state === "cancelled" ? t("研究已请求停止，工具结果待核对") : snapshot.state === "interrupted" ? t("上次研究意外中断") : t("工具结果待核对")}</strong><p>{snapshot.state === "cancelled" ? t("已请求停止研究，原任务不会自动重跑。") : snapshot.state === "interrupted" ? t("已保存的内容已恢复，原任务不会自动重跑。") : t("已保留当前状态，原任务不会自动重跑。")}{snapshot.recovery?.acknowledgementRequired ? snapshot.recovery.unconfirmedTools > 0 ? t("{0} 次工具调用的结果待核对，请核对后再继续提问。", [snapshot.recovery.unconfirmedTools]) : t("执行记录不完整，无法确认工具是否运行，请核对后再继续提问。") : t("可以继续提问，或新建研究。")}</p>
          {snapshot.recovery?.acknowledgementRequired && <button className="action" onClick={() => void store.acknowledgeInterruption()}>{t("我已核对，继续提问")}</button>}
        </div>}
        {snapshot && ["cancelled", "failed", "interrupted"].includes(snapshot.state) && snapshot.identity.runId && client.continue && !snapshot.recovery?.acknowledgementRequired && <div className="recovery-notice"><p>{t("这次研究尚未完成。服务会检查能否安全继续；若不能，请核对后提交新问题。")}</p><button className="action" onClick={() => { setOperationError(""); void store.continueRun().catch(error => setOperationError(error instanceof Error ? error.message : t("继续研究失败。"))); }}>{t("继续未完成的研究")}</button></div>}
        {view.phase === "loading" && <p role="status" className="empty-state">{t("正在读取会话…")}</p>}
        {snapshot && <Transcript key={selected} snapshot={snapshot} positions={positions} onEvidence={() => openResearch("evidence")} onReport={() => openResearch("report")} onSuggestion={text => { store.setDraft(text); focusInput(); }}
          renderMarketCards={turn => <>
            {turn.activity?.map(activity => renderMarketCard(turn, activity, "session"))}
            {SessionChartGallery && turn.activity?.map(activity => {
              const card = activity.marketCard;
              return isResearchMarketCard(card) && card.kind === "history"
                ? <Suspense key={activity.id} fallback={null}><SessionChartGallery rows={card.rows} /></Suspense>
                : null;
            })}
            {turn.activity?.some(item => item.marketCard?.kind === "history") && <Suspense fallback={null}><ResearchObservations activity={turn.activity} /></Suspense>}
          </>} />}
        {!snapshot && view.phase !== "loading" && <div className="empty-state research-welcome"><span className="eyebrow">{t("研究工作台")}</span><h2>{view.sessions.length ? t("这条会话暂时无法打开") : t("连接工作区后开始研究")}</h2><p>{view.sessions.length ? t("请切换其他会话或新建研究，原记录会保留。") : t("当前没有可打开的会话。请检查连接或新建研究。")}</p><div className="welcome-actions"><button className="action" onClick={() => client.mode !== "disconnected" ? void store.create().then(focusInput) : openSettings("reading", false, true)}>{client.mode !== "disconnected" ? t("新建研究") : t("了解当前连接方式")}</button><button className="text-action" onClick={() => void store.load()}>{t("重试连接")}</button></div></div>}
      </main>
      <Overview elementRef={overviewElement} hidden={!overview} snapshot={view.market ?? snapshot?.market ?? null} error={view.marketError} onRefresh={client.refreshMarket ? failedOnly => void store.refreshMarket(failedOnly) : undefined} portfolio={view.preferences.portfolio} research={canvasTurn && canvasActivity ? renderMarketCard(canvasTurn, canvasActivity, "canvas") : undefined} onBackToMarket={returnToMarket} expanded={overviewExpanded} onExpand={() => { setSidebar(false); if (overviewExpanded) restoreOverviewScroll.current = true; else collapsedOverviewScroll.current = overviewElement.current?.scrollTop ?? 0; if (overviewExpanded && window.innerWidth <= 760) setOverview(false); setOverviewExpanded(!overviewExpanded); if (overviewExpanded && window.innerWidth <= 760) focusInput(); }} onClose={closeOverview}>
        {snapshot && client.readThesis && client.establishThesis && client.saveThesisReview && <ThesisDashboard key={selected} client={client} snapshot={snapshot} portfolio={view.preferences.portfolio} refresh={() => store.select(selected)} onReport={artifact => { setReport({ sessionId: selected, artifact }); setResearch(null); }} />}
      </Overview>
      {reportOpen && snapshot && <Suspense fallback={<p role="status">{t("正在打开报告视图…")}</p>}><ReportView key={report.artifact.id + report.artifact.sha256} client={client} language={clientSettings.language}
        request={{ workspaceId: snapshot.identity.workspaceId, sessionId: selected, artifactId: report.artifact.id, sha256: report.artifact.sha256 }} artifact={report.artifact} onClose={closeReport} /></Suspense>}
      {!reportOpen && expandedPrice && isResearchMarketCard(expandedCard) && "rows" in expandedCard && <Suspense fallback={null}>
        <ExpandedPriceView card={expandedCard} view={chartViews[JSON.stringify([selected, expandedPrice.turnId, expandedPrice.activityId])]} onClose={closePriceDetails} />
      </Suspense>}
    </div>
    <Composer key={selected} client={client} sessionId={selected} text={view.draft}
      onText={text => store.setDraft(text)}
      disabled={!snapshot || view.phase !== "ready"} running={!!running} sendKey={clientSettings.sendKey} onCancel={() => void store.cancel()} onCommand={command}
      submitBlocked={!!snapshot?.recovery?.acknowledgementRequired}
      onSubmit={text => store.submit(text)} />
    <Footer preferences={view.preferences} mode={client.mode} onOpen={openSettings} />
    <Suspense fallback={<div className="overlay-loading" role="status">{t("正在打开面板…")}</div>}>
    {dialog && <Settings key={selected} page={dialog} setPage={page => { setFocusPortfolio(false); setFocusVersion(false); setDialog(page); }} onClose={() => setDialog(null)} focusPortfolio={focusPortfolio} focusVersion={focusVersion} preferences={view.preferences}
      onPreferences={p => store.preferences(p)} client={client} onSettingsSaved={() => store.refreshPreferences()} snapshot={snapshot} title={session?.name ?? ""} onRename={title => store.rename(title)}
      canDelete={!!client.deleteSession} onDelete={() => store.deleteSession()} clientSettings={clientSettings} onClientSettings={updateClientSettings} settingsSaved={settingsSaved} onStop={() => void store.cancel()} mode={client.mode} />}
    {research && snapshot && <ResearchDialog key={selected} page={research} setPage={setResearch} snapshot={snapshot} title={sessionName ?? t("当前研究")} onClose={() => setResearch(null)}
      canSave={!!client.save} canOpen={!!client.reload} canReview={!!client.review} onSave={() => store.saveReport()} onOpen={artifact => store.openReport(artifact)} onReview={async (artifact, text) => { if (await store.reviewReport(artifact, text)) setResearch(null); }}
      onPreview={client.readReport ? artifact => { setReport({ sessionId: selected, artifact }); setResearch(null); } : undefined} />}
    </Suspense>
  </div></TextContext.Provider>;
}
