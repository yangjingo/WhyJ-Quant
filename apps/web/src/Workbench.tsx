import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useCallback, useRef, useState, useSyncExternalStore } from "react";
import type { ArtifactSummary, WorkbenchClient } from "./client/contract";
import { isResearchMarketCard } from "../../../src/types/research-market-card";
import type { DailyIndicatorTarget } from "./features/research-market/DailyIndicators";
import { createWorkbenchStore } from "./state/workbench-store";
import { ResearchWelcome } from "./components/ResearchWelcome";
import { Composer } from "./components/Composer";
import { Header, Sessions, Footer, watchlistControls } from "./components/Chrome";
import { Icon, IconButton } from "./components/UI";
import { Transcript, Overview, MessageBody, turnKey, type ChartViews, type TurnActions } from "./components/Research";
import type { DialogPage } from "./components/Settings";
import type { EvidenceTarget } from "./components/ResearchEvidence";
import type { ResearchPage, ReportReturn } from "./components/ResearchDialog";
import { SessionRunBadge } from "./components/RunStatus";
import { readClientSettings, writeClientSettings, type ClientSettings } from "./state/client-settings";
import { displaySessionName, TextContext, textFor } from "./i18n";

const Settings = lazy(() => import("./components/Settings").then(module => ({ default: module.Settings })));
const ResearchDialog = lazy(() => import("./components/ResearchDialog").then(module => ({ default: module.ResearchDialog })));
const ReportView = lazy(() => import("./components/ReportView").then(module => ({ default: module.ReportView })));
const ExpandedPriceView = lazy(() => import("./features/research-market/Cards").then(module => ({ default: module.ExpandedPriceView })));
type CardSelection = { sessionId: string; turnId: string; activityId: string };

/** Browser and Electron mount the same presentation with an entry-supplied client. */
export function Workbench({ client }: { client: WorkbenchClient }) {
  const store = useMemo(() => createWorkbenchStore(client), [client]);
  const view = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => store.connect(), [store]);
  const [sidebar, setSidebar] = useState(false);
  const [overview, setOverview] = useState(() => window.innerWidth > 760);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [canvasSelection, setCanvasSelection] = useState<(CardSelection & { dailyGroup?: DailyIndicatorTarget }) | null>(null);
  const [expandedPrice, setExpandedPrice] = useState<(CardSelection & { trigger: HTMLButtonElement }) | null>(null);
  const [chartViews, setChartViews] = useState<ChartViews>({});
  const overviewElement = useRef<HTMLElement>(null);
  const collapsedOverviewScroll = useRef(0);
  const restoreOverviewScroll = useRef(false);
  const [dialog, setDialog] = useState<DialogPage | null>(null);
  const returnToDraft = useRef(false);
  const [focusPortfolio, setFocusPortfolio] = useState(false);
  const [focusVersion, setFocusVersion] = useState(false);
  const [evidenceTarget, setEvidenceTarget] = useState<EvidenceTarget>();
  const [research, setResearch] = useState<ResearchPage | null>(null);
  const [report, setReport] = useState<{ workspaceId: string; sessionId: string; artifact: ArtifactSummary; origin?: ReportReturn } | null>(null);
  const [restoreReport, setRestoreReport] = useState<ReportReturn>();
  const [positions] = useState(() => new Map<string, number>());
  const [clientSettings, setClientSettings] = useState<ClientSettings>(readClientSettings);
  const t = textFor(clientSettings.language);
  const connectionError = typeof view.error === "string" ? t(view.error) : view.error && t(view.error.message, view.error.values);
  useLayoutEffect(() => { document.documentElement.lang = clientSettings.language; }, [clientSettings.language]);
  const [settingsSaved, setSettingsSaved] = useState<boolean>();
  const updateClientSettings = (next: ClientSettings) => { setClientSettings(next); setSettingsSaved(writeClientSettings(next)); };
  const session = view.sessions.find(s => s.sessionId === view.selected);
  const sessionName = session ? displaySessionName(session, t) : undefined;
  const snapshot = view.snapshot;
  const offlineWelcome = view.phase === "error" && snapshot?.turns.length === 0;
  const market = view.market ?? snapshot?.market;
  const running = snapshot?.state === "running";
  const selected = view.selected ?? "";
  const reportOpen = !!report && report.sessionId === selected && report.workspaceId === snapshot?.identity.workspaceId && snapshot.identity.sessionId === selected;
  useEffect(() => { setReport(null); setExpandedPrice(null); setRestoreReport(undefined); }, [selected]);
  useEffect(() => { if (!research) setRestoreReport(undefined); }, [research]);
  const closeReport = () => { setReport(null); requestAnimationFrame(() => document.getElementById("sessionTitle")?.focus()); };

  const openSettings = (page: DialogPage, portfolio = false, version = false) => { setResearch(null); setFocusPortfolio(portfolio); setFocusVersion(version); setDialog(page); };
  const openResearch = useCallback((page: ResearchPage, target?: EvidenceTarget) => {
    setEvidenceTarget(target); setDialog(null); setResearch(page);
  }, []);
  const focusOverviewAction = useCallback((selector: string) => requestAnimationFrame(() => {
    const panel = overviewElement.current;
    if (!panel) return;
    panel.scrollTop = 0;
    panel.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
  }), []);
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
  const resolveCard = (target: CardSelection | null) => {
    if (!target || target.sessionId !== selected || snapshot?.identity.sessionId !== selected) return;
    const { turnId, activityId } = target, turn = snapshot.turns.find(item => item.id === turnId);
    const block = turn?.blocks.find(item => item.type === "genui" && item.toolCallId === activityId);
    const card = turn?.activity?.find(item => item.id === activityId)?.marketCard;
    if (block && isResearchMarketCard(card)) return { block, turnId, card, view: chartViews[turnKey(selected, turnId)]?.[activityId] };
  };
  const canvas = resolveCard(canvasSelection), expanded = resolveCard(expandedPrice);
  const workspaceId = snapshot?.identity.workspaceId;
  const actions = useMemo<TurnActions>(() => ({
    evidence: () => openResearch("evidence"),
    inspect: (turnId, activityId, date) => openResearch("evidence", workspaceId ? { workspaceId, sessionId: selected, turnId, activityId, date } : undefined),
    expand: (turnId, activityId, trigger) => setExpandedPrice({ sessionId: selected, turnId, activityId, trigger }),
    changeView(turnId, activityId, chart) {
      const key = turnKey(selected, turnId);
      setChartViews(previous => ({ ...previous, [key]: { ...previous[key], [activityId]: chart } }));
    },
    open(turnId, activityId, dailyGroup) {
      setCanvasSelection({ sessionId: selected, turnId, activityId, dailyGroup });
      setSidebar(false); setOverview(true);
      if (window.innerWidth <= 760) setOverviewExpanded(true);
      if (typeof dailyGroup !== "object") focusOverviewAction(".overview-back-action");
    },
  }), [workspaceId, selected, openResearch, focusOverviewAction]);
  const returnToMarket = () => { setCanvasSelection(null); focusOverviewAction(".overview-size-action"); };
  const watchlist = watchlistControls(view.market?.watchlist, workspaceId, store.editWatchlist, () => { closePriceDetails(false); setReport(null); setSidebar(false); setOverview(true); returnToMarket(); });
  const fieldTarget = canvas?.card.kind === "tsp-daily" && typeof canvasSelection?.dailyGroup === "object"
    ? canvasSelection.dailyGroup : null;
  const closeOverview = () => {
    if (overviewExpanded) restoreOverviewScroll.current = true;
    setOverviewExpanded(false);
    setOverview(false);
    if (fieldTarget) setCanvasSelection(null);
    requestAnimationFrame(() => {
      const trigger = fieldTarget?.trigger;
      if (trigger?.isConnected) trigger.focus();
      else document.querySelector<HTMLButtonElement>(".topbar [aria-controls=overview]")?.focus({ preventScroll: true });
    });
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
      if (view.phase === "ready" && running && event.ctrlKey && !event.altKey && !event.metaKey && !event.repeat && !event.isComposing && event.key.toLowerCase() === "g") {
        event.preventDefault(); void store.cancel();
      }
    };
    window.addEventListener("keydown", stop);
    return () => window.removeEventListener("keydown", stop);
  }, [running, store, view.phase]);
  const command = (name: string) => {
    if (name === "clear") { void store.create().then(focusInput); return true; }
    if (name === "resume") { closePriceDetails(false); if (window.innerWidth <= 760) setOverview(false); setSidebar(true); return true; }
    if (name === "evidence" || name === "artifact") { openResearch(name === "evidence" ? "evidence" : "report"); return true; }
    if (name === "config" || name === "portfolio") { openSettings(name === "config" ? "reading" : "source", name === "portfolio"); return true; }
    return false;
  };
  return <TextContext.Provider value={t}><div id="app" className={"app " + (sidebar ? "sidebar-open " : "") + (overview ? "" : "no-panel ") + (overviewExpanded ? "overview-expanded " : "") + (reportOpen ? "report-open" : "")} style={{ "--answer-font-size": clientSettings.fontSize + "px" } as React.CSSProperties}>
    <Header title={sessionName ?? t("研究工作台")} code={session?.code ?? ""} instruments={session?.instruments} desktop={window.location.protocol === "app:" && window.location.hostname === "desktop"}
      sidebar={sidebar} overview={overview} onSidebar={() => { closePriceDetails(false); if (window.innerWidth <= 760 && !overviewExpanded) setOverview(false); setSidebar(!sidebar); }} onNew={() => { closePriceDetails(false); void store.create().then(focusInput); }}
      onSettings={() => openSettings("reading")} onOverview={() => { closePriceDetails(false); setSidebar(false); if (fieldTarget && overview) { closeOverview(); return; } if (overviewExpanded) { restoreOverviewScroll.current = true; setOverviewExpanded(false); if (window.innerWidth <= 760) setOverview(false); } else { setOverview(!overview); } }} />
    <div className="workspace">
      {sidebar && <Sessions watchlist={watchlist} sessions={view.sessions} active={selected} onSelect={id => void store.select(id).then(() => { if (window.innerWidth <= 760) setSidebar(false); focusInput(); })} onNew={() => void store.create().then(() => { if (window.innerWidth <= 760) setSidebar(false); focusInput(); })} onClose={closeSidebar}
        onArchive={client.archiveSession ? store.archiveSession : undefined} onDelete={client.deleteSession ? store.deleteSession : undefined} />}
      <main className="session-panel" aria-hidden={reportOpen || undefined}>
        <div className="section-label">
          <button id="sessionTitle" title={t("会话设置")} onClick={() => openSettings("session")}><span className="dot">◉</span>{sessionName ?? t("研究会话")}</button>
          <div className="session-actions">
            {snapshot && <IconButton name="file-text" label={t("研究成果")} onClick={() => openResearch("conclusion")} />}
            <SessionRunBadge state={snapshot?.state} loading={view.phase === "loading"} hasSessions={view.sessions.length > 0} />
          </div>
        </div>
        {connectionError && <div role="alert" className="connection-error">{connectionError} {!offlineWelcome && <button onClick={() => void store.load()}>{t("重新连接")}</button>}<button aria-label={t("关闭提示")} onClick={store.clearError}><Icon name="x" /></button></div>}
        {view.storageWarning && <div role="status" className="connection-error">{t(view.storageWarning)}</div>}
        {view.phase === "loading" && <p role="status" className="empty-state">{t("正在读取会话…")}</p>}
        {snapshot && <Transcript key={selected} snapshot={snapshot} positions={positions} actions={actions} views={chartViews} onReport={() => openResearch("report")}>
          {view.phase !== "loading" && <ResearchWelcome key={snapshot.identity.workspaceId} preferences={view.preferences} offline={offlineWelcome} hasDraft={!!view.draft}
            marketUnavailable={!!view.marketError || ["error", "timeout", "unavailable"].includes(market?.status ?? "")}
            onSettings={page => { returnToDraft.current = true; openSettings(page); }} onReconnect={() => void store.load().then(focusInput)}
            onChoose={text => { if (text !== undefined) store.setDraft(text); focusInput(); }} />}
        </Transcript>}
        {!snapshot && view.phase !== "loading" && <div className="empty-state research-welcome"><span className="eyebrow">{t("研究工作台")}</span><h2>{view.sessions.length ? t("这条会话暂时无法打开") : t("连接工作区后开始研究")}</h2><p>{view.sessions.length ? t("请切换其他会话或新建研究，原记录会保留。") : t("当前没有可打开的会话。请检查连接或新建研究。")}</p><div className="welcome-actions"><button className="action" onClick={() => client.mode !== "disconnected" ? void store.create().then(focusInput) : openSettings("reading", false, true)}>{client.mode !== "disconnected" ? t("新建研究") : t("了解当前连接方式")}</button><button className="text-action" onClick={() => void store.load()}>{t("重试连接")}</button></div></div>}
      </main>
      <Overview elementRef={overviewElement} hidden={!overview} snapshot={market ?? null} error={view.marketError} onRefresh={client.refreshMarket ? failedOnly => void store.refreshMarket(failedOnly) : undefined} portfolio={watchlist?.active ?? view.preferences.portfolio} research={canvas && <MessageBody key={JSON.stringify([selected, canvas.turnId, canvas.block.id])} {...canvas} actions={actions} canvas dailyGroup={canvasSelection?.dailyGroup} />} onBackToMarket={returnToMarket} onDismissIndicator={fieldTarget ? closeOverview : undefined} expanded={overviewExpanded} onExpand={() => { if (fieldTarget && overviewExpanded && window.innerWidth <= 760) { closeOverview(); return; } setSidebar(false); if (overviewExpanded) restoreOverviewScroll.current = true; else collapsedOverviewScroll.current = overviewElement.current?.scrollTop ?? 0; if (overviewExpanded && window.innerWidth <= 760) setOverview(false); setOverviewExpanded(!overviewExpanded); if (overviewExpanded && window.innerWidth <= 760) focusInput(); }}
        onClose={closeOverview} />
      {reportOpen && snapshot && <Suspense fallback={<p role="status">{t("正在打开报告视图…")}</p>}><ReportView key={report.artifact.id + report.artifact.sha256} client={client} language={clientSettings.language}
        request={{ workspaceId: snapshot.identity.workspaceId, sessionId: selected, artifactId: report.artifact.id, sha256: report.artifact.sha256 }} artifact={report.artifact} onClose={closeReport}
        onRecords={client.readThesis && client.establishThesis && client.saveThesisReview && (() => { setRestoreReport(report.artifact.kind ? undefined : report.origin); setReport(null); openResearch("records"); })}
        onVersions={report.origin && (() => { setRestoreReport(report.origin); setReport(null); openResearch("report"); })} /></Suspense>}
      {!reportOpen && expanded && "rows" in expanded.card && <Suspense fallback={null}>
        <ExpandedPriceView card={expanded.card} view={expanded.view} onClose={closePriceDetails} />
      </Suspense>}
    </div>
    <Composer key={JSON.stringify([snapshot?.identity.workspaceId, selected])} client={client} sessionId={selected} text={view.draft}
      onText={text => store.setDraft(text)}
      disabled={!snapshot || view.phase !== "ready"} running={!!running} sendKey={clientSettings.sendKey} onCancel={() => void store.cancel()} onCommand={command}
      recovery={snapshot ? { snapshot, pending: view.recoveryPending, error: view.recoveryError, onReload: store.load,
        onReview: client.acknowledgeInterruption && (() => store.acknowledgeInterruption(snapshot)),
        onContinue: client.continue && (() => void store.continueRun(snapshot)) } : undefined}
      onSubmit={text => store.submit(text)} />
    <Footer watchlist={watchlist} preferences={view.preferences} mode={client.mode} onOpen={openSettings} />
    <Suspense fallback={<div className="overlay-loading" role="status">{t("正在打开面板…")}</div>}>
    {dialog && <Settings watchlist={watchlist} key={selected} page={dialog} setPage={page => { setFocusPortfolio(false); setFocusVersion(false); setDialog(page); }} onClose={() => {
      setDialog(null); if (settingsSaved) setSettingsSaved(undefined);
      if (returnToDraft.current) { returnToDraft.current = false; focusInput(); }
    }} focusPortfolio={focusPortfolio} focusVersion={focusVersion} preferences={view.preferences}
      onPreferences={p => store.preferences(p)} client={client} onSettingsSaved={() => store.refreshPreferences()} snapshot={snapshot} title={session?.name ?? ""} onRename={title => store.rename(title)}
      canDelete={!!client.deleteSession} onDelete={() => store.deleteSession()} clientSettings={clientSettings} onClientSettings={updateClientSettings} settingsSaved={settingsSaved} onStop={() => void store.cancel()} mode={client.mode} />}
    {research && snapshot && <ResearchDialog key={JSON.stringify([snapshot.identity.workspaceId, selected])} page={research} setPage={setResearch} evidenceTarget={evidenceTarget?.sessionId === selected ? evidenceTarget : undefined} snapshot={snapshot} views={chartViews} title={sessionName ?? t("当前研究")} onClose={() => setResearch(null)}
      client={client} portfolio={view.preferences.portfolio} refresh={async () => { if (store.getSnapshot().selected === selected) await store.select(selected); }} onSave={() => store.saveReport()} onOpen={artifact => store.openReport(artifact)} onReview={async (artifact, text) => { if (await store.reviewReport(artifact, text)) setResearch(null); }}
      restoreReport={restoreReport} onPreview={client.readReport ? origin => { setReport({ workspaceId: snapshot.identity.workspaceId, sessionId: selected, artifact: origin.artifact, origin }); setResearch(null); } : undefined} />}
    </Suspense>
  </div></TextContext.Provider>;
}
