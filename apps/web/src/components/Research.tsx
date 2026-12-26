import { lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { turnText, type ContentBlock, type MarketSnapshot, type SessionSnapshot, type ToolActivity, type Turn } from "../client/contract";
import { isResearchMarketCard } from "../../../../src/types/research-market-card";
import type { ChartView } from "../features/research-market/Cards";
import type { DailyIndicatorGroup } from "../features/research-market/DailyIndicators";
import { useText } from "../i18n";
import { Icon, IconButton } from "./UI";
import { confidenceLabels } from "../presentation";
import { RunStatus, elapsedLabel } from "./RunStatus";
import { ToolHistory } from "./ToolHistory";
import { Thinking } from "./Thinking";

const FOLLOW_THRESHOLD = 24;
const AnswerMarkdown = lazy(() => import("./Markdown").then(module => ({ default: module.ResearchMarkdown })));
const ResearchCard = lazy(() => import("../features/research-market/Cards").then(module => ({ default: module.ResearchCard })));
const ResearchObservations = lazy(() => import("../features/research-market/Cards").then(module => ({ default: module.ResearchObservations })));
const MarketOverviewCards = lazy(() => import("../features/research-market/Cards").then(module => ({ default: module.MarketOverviewCards })));
const marketTime = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
export function displayMarketTime(value: string): string {
  return /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)) ? marketTime.format(new Date(value)) : value || "尚未刷新";
}

const messageDate = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
export function displayMessageTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? messageDate.format(date) : "时间未知";
}

export const turnKey = (sessionId: string, turnId: string) => JSON.stringify([sessionId, turnId]);
export type ChartViews = Record<string, Record<string, ChartView>>;
export interface TurnActions {
  evidence(): void;
  open(turnId: string, activityId: string, group?: DailyIndicatorGroup): void;
  expand(turnId: string, activityId: string, trigger: HTMLButtonElement): void;
  changeView(turnId: string, activityId: string, chart: ChartView): void;
}

export const MessageBody = memo(function MessageBody({ block, streaming, turnId, card, view, actions, canvas, dailyGroup }: {
  block: ContentBlock; streaming?: boolean; turnId: string; card?: ToolActivity["marketCard"]; view?: ChartView; actions?: TurnActions; canvas?: boolean; dailyGroup?: DailyIndicatorGroup;
}) {
  const t = useText();
  const [localView, setLocalView] = useState<ChartView>();
  if (block.type === "markdown") return <div className="markdown-body"><Suspense fallback={<p className="plain-answer">{block.text}</p>}><AnswerMarkdown text={block.text} streaming={streaming} /></Suspense></div>;
  if (!isResearchMarketCard(card)) return <p className="supporting">{t("暂不可用")}</p>;
  const id = block.toolCallId, controls = !canvas && actions;
  return <Suspense fallback={<p className="supporting" role="status">{t("行情卡片加载中…")}</p>}>
    <ResearchCard card={card} pane={canvas ? "canvas" : "session"} dailyGroup={dailyGroup} view={localView ?? view}
      changeView={actions ? chart => actions.changeView(turnId, id, chart) : setLocalView}
      openDailyGroup={controls && card.kind === "tsp-daily" ? group => controls.open(turnId, id, group) : undefined}
      actions={controls && card.kind !== "tsp-daily" && <div className="research-market-actions">
        {"rows" in card && <IconButton className="research-expand-action" name="maximize-2" label={t("展开行情")} onClick={event => controls.expand(turnId, id, event.currentTarget)} />}
        <IconButton name="panel-right-open" label={t("在 Canvas 打开")} controls="overview" onClick={() => controls.open(turnId, id)} />
      </div>} />
  </Suspense>;
});

type RowsProps = { views?: ChartViews; actions?: TurnActions; onCopy(status: string): void };
const TurnRow = memo(function TurnRow({ turn, charts, actions, onCopy }: Omit<RowsProps, "views"> & { turn: Turn; charts?: Record<string, ChartView> }) {
  const t = useText();
  const cards = useMemo(() => turn.activity?.length ? new Map(turn.activity.map(item => [item.id, item.marketCard])) : undefined, [turn.activity]);
  const assistant = turn.role === "assistant";
  const elapsed = assistant && turn.state === "settled" && elapsedLabel(turn, 0, t);
  const copy = async () => {
    onCopy("");
    try { await navigator.clipboard.writeText(turnText(turn)); onCopy(t("已复制")); }
    catch { onCopy(t("无法复制，请手动选择文本")); }
  };
  return <article className={"turn turn-" + turn.role} data-state={turn.state}>
    {!assistant ? <div className="question"><span className="prompt">›</span><p>{turnText(turn)}</p></div> : <>
      {turn.state !== "settled" && <RunStatus turn={turn} />}
      <Thinking state={turn.state} phase={turn.phase} thinking={turn.thinking} />
      <ToolHistory state={turn.state} activity={turn.activity} onEvidence={actions?.evidence} />
      <span className="assistant-label">WhyJ</span>
      <div className="answer">{turn.blocks.length ? turn.blocks.map(block => {
        const id = block.type === "genui" ? block.toolCallId : undefined;
        return <MessageBody key={block.id} block={block} streaming={turn.state === "running" && turn.blocks.at(-1) === block} turnId={turn.id} actions={id ? actions : undefined}
          card={id ? cards?.get(id) : undefined} view={id ? charts?.[id] : undefined} />;
      }) : <p className="waiting-message">{turn.state === "running" ? t("Agent 正在处理，你可以继续写下一条草稿。") : t("本轮未返回文字内容。")}</p>}</div>
      {turn.activity?.some(item => item.marketCard?.kind === "history") && <Suspense fallback={null}><ResearchObservations activity={turn.activity} /></Suspense>}
    </>}
    <div className="turn-meta">
      <span><time dateTime={turn.at} title={turn.at}>{t(displayMessageTime(turn.at))}</time>{elapsed && <span>{t(" · 用时 {0}", [elapsed])}</span>}</span>
      {turn.blocks.some(block => block.type === "markdown" && block.text) && <IconButton name="copy" label={assistant ? t("复制回答") : t("复制问题")} onClick={copy} />}
    </div>
  </article>;
});

export function EvidenceCounts({ snapshot }: { snapshot: SessionSnapshot }) {
  const t = useText();
  const { evidence } = snapshot.output;
  let tools = 0, succeeded = 0;
  for (const turn of snapshot.turns) {
    for (const item of turn.activity ?? []) {
      tools++;
      if (item.state === "completed") succeeded++;
    }
  }
  return <span className="evidence-counts">
    <span>{evidence.length ? t("可用来源 {0}/{1}", [evidence.filter(item => item.available).length, evidence.length]) : t("无来源记录")}</span>
    {tools > 0 && <span>{t("工具成功 {0}/{1}", [succeeded, tools])}</span>}
  </span>;
}

export function TurnRows({ snapshot, views, ...props }: RowsProps & { snapshot: Pick<SessionSnapshot, "identity" | "turns"> }) {
  return snapshot.turns.map(turn => <TurnRow key={turnKey(snapshot.identity.sessionId, turn.id)} turn={turn} charts={views?.[turnKey(snapshot.identity.sessionId, turn.id)]} {...props} />);
}

export function Transcript({ snapshot, positions, actions, views, onReport, onSuggestion }: {
  snapshot: SessionSnapshot; positions: Map<string, number>; actions: TurnActions; views: ChartViews; onReport(): void; onSuggestion(text: string): void;
}) {
  const t = useText();
  const stream = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const id = snapshot.identity.sessionId;
  const hasResults = snapshot.output.evidence.length > 0 || snapshot.output.artifacts.length > 0;
  const hasEvidenceEntry = hasResults || snapshot.output.conclusion.statement || snapshot.turns.some(turn => turn.activity?.length);
  const [away, setAway] = useState(() => positions.has(id));
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(""), 4000);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  const observedTop = useRef(0);
  let index = snapshot.turns.length - 1;
  while (index >= 0 && snapshot.turns[index]?.role !== "user") index--;
  const lastUserTurn = snapshot.turns[index]?.id;
  const previousUserTurn = useRef(lastUserTurn);
  const suggestions = [
    { label: t("用假设数据计算三种仓位情景"), text: t("请调用 calculate_position_scenarios：假设100股、成本每股10元、给定2026-10-23收盘12元、币种CNY，计算下跌10%、不变、上涨10%的盈亏。仅使用这些假设输入，不取实时行情，不作投资建议。") },
    { label: t("判断一次回撤，需要先收集哪些证据？"), text: t("我应该收集哪些证据，才能判断回撤结构？请区分必要数据、计算方法和还不能下的结论。") },
    { label: t("梳理一个可以验证的研究问题"), text: t("帮我把一个投资疑问整理成研究问题。请先询问研究对象、时间范围和我已有的材料，不预设结论。") },
  ];
  // A missing manual position follows the bottom. ResizeObserver also sees lazy cards and text reflow.
  const restore = (el: HTMLDivElement) => {
    el.scrollTop = positions.get(id) ?? el.scrollHeight;
    observedTop.current = el.scrollTop;
  };
  useLayoutEffect(() => {
    const el = stream.current!, content = thread.current!;
    if (lastUserTurn && previousUserTurn.current !== lastUserTurn) positions.delete(id);
    previousUserTurn.current = lastUserTurn;
    setAway(positions.has(id));
    restore(el);
    const observer = new ResizeObserver(() => {
      const bottom = Math.max(0, el.scrollHeight - el.clientHeight);
      // Leave pending manual scroll events alone, including while a new token arrives.
      if (el.clientHeight && Math.abs(el.scrollTop - Math.min(observedTop.current, bottom)) <= 1) restore(el);
    });
    observer.observe(content);
    observer.observe(el);
    return () => observer.disconnect();
  }, [id, positions, lastUserTurn]);

  const jumpToLatest = () => {
    const el = stream.current!;
    positions.delete(id);
    setAway(false);
    restore(el);
    el.focus({ preventScroll: true });
  };
  return <><div id="stream" ref={stream} className="stream" role="region" aria-label={t("研究会话")} tabIndex={0} onScroll={event => {
    const el = event.currentTarget;
    if (!el.clientHeight) return;
    const floor = Math.max(0, el.scrollHeight - el.clientHeight);
    // Browser clamping and delayed events from our own writes preserve follow intent.
    if (Math.abs(el.scrollTop - Math.min(observedTop.current, floor)) <= 1) return;
    observedTop.current = el.scrollTop;
    if (floor - el.scrollTop <= FOLLOW_THRESHOLD) positions.delete(id);
    else positions.set(id, el.scrollTop);
    setAway(positions.has(id));
  }}>
    {!snapshot.turns.length && <div className="empty-state research-welcome"><span className="eyebrow">{t("从一个明确的问题开始")}</span><h2>{t("开始一份研究")}</h2><p>{t("本机 Agent 已连接。可以先用给定数据验证工具；真实行情来源需要单独配置。")}</p><div className="starter-questions">{suggestions.map(item => <button key={item.label} onClick={() => onSuggestion(item.text)}>{item.label}<span aria-hidden="true">↗</span></button>)}</div><p className="supporting">{t("点击只会填入草稿。请核对并修改后再发送。")}</p></div>}
    <div className="thread-inner" ref={thread}>
    <TurnRows snapshot={snapshot} views={views} actions={actions} onCopy={setCopyStatus} />
    {snapshot.output.conclusion.statement && <section className="conclusion"><span className="eyebrow">{snapshot.state === "running" ? t("上次已记录的结论 · 本轮尚未结束") : t("已记录的研究结论")}</span><h2>{snapshot.output.conclusion.statement}</h2><p>{snapshot.output.conclusion.boundary}</p><small>{snapshot.output.conclusion.settled ? t("结论已记录") : t("尚未完成")}{t(" · 模型置信度")}{snapshot.output.conclusion.confidence ? ": " + t(confidenceLabels[snapshot.output.conclusion.confidence]) : t("未提供")}{t(" · 不代表独立核验")}</small></section>}
    {hasEvidenceEntry && <div className="result-links">
      <button className="evidence-link" onClick={actions.evidence}>
        <span>{t("查看证据")} <span aria-hidden="true">↗</span></span><EvidenceCounts snapshot={snapshot} />
      </button>
      {hasResults && <button onClick={onReport}>{t("研究报告 ")}<span>{snapshot.output.artifacts.length}{t(" 个版本")}</span> ↗</button>}
    </div>}
    </div>
  </div>{copyStatus && <span className="copy-feedback" role="status">{copyStatus}</span>}{away && <IconButton className="jump-latest" name="arrow-down" label={t("回到底部")} onClick={jumpToLatest} />}</>;
}

export function Overview({ snapshot, portfolio, error, onRefresh, onClose, expanded, onExpand, hidden, elementRef, children, research, onBackToMarket }: {
  snapshot: MarketSnapshot | null; portfolio: string; error?: string | null; onRefresh?(failedOnly: boolean): void; onClose(): void;
  expanded: boolean; onExpand(): void; hidden?: boolean; elementRef?: React.Ref<HTMLElement>; children?: React.ReactNode; research?: React.ReactNode;
  onBackToMarket?(): void;
}) {
  const t = useText();
  const rows = snapshot?.quotes ?? [];
  const status = error ? "error" : (snapshot?.status ?? "idle");
  const busy = snapshot?.status === "fetching";
  const title = t(research ? "研究画布" : "行情概览");
  const states = { idle: "尚未刷新", fetching: "正在刷新", success: "刷新完成", partial: "部分可用，请核对日期", unavailable: "暂无可用数据，请重试或检查数据源", timeout: "刷新超时，已有数据保留", error: "刷新失败，已有数据保留" };
  const provider = snapshot?.source.provider ?? t("等待数据源返回");
  const updated = t(displayMarketTime(snapshot?.refreshedAt ?? ""));
  const interval = snapshot?.pollIntervalMs;
  const cadence = interval === undefined ? undefined : interval > 0 ? t("约 {0} 秒", [interval / 1000]) : t("已暂停");
  const cadenceLabel = interval === undefined ? undefined : interval > 0 ? t("自动刷新 · 约 {0} 秒", [interval / 1000]) : t("自动刷新已暂停");
  const count = snapshot ? t("{0}/{1} 可用", [snapshot.source.available, snapshot.source.total]) : "";
  const stateLabel = error ? t(error) : t(states[status]);
  return <aside id="overview" ref={elementRef} hidden={hidden} className="overview" data-market-colors={snapshot?.colorScheme ?? "red-up"} aria-label={title}>
    <div className="section-label overview-heading">
      <div className="overview-heading-title">
        {research && onBackToMarket && <IconButton name="arrow-left" className="overview-back-action" label={t("返回行情概览")} onClick={onBackToMarket} />}
        <h2 title={research ? undefined : title}>{research ? title : <><Icon name="chart-no-axes-combined" /><span className="sr-only">{title}</span></>}</h2>
      </div>
      <div className="overview-heading-actions">
        {!research && onRefresh && <IconButton name="refresh-cw" label={t("刷新行情")} disabled={busy} onClick={() => onRefresh(false)} />}
        <IconButton className="overview-size-action" name={expanded ? "minimize-2" : "maximize-2"}
          label={t(expanded ? "返回对话" : research ? "展开画布" : "展开概览")} onClick={onExpand} />
        <IconButton name="x" label={t(research ? "关闭画布" : "收起概览")} onClick={onClose} />
      </div>
    </div>
    <div className="overview-content">
      {research ?? <div className="overview-grid">
        <div className="overview-market">
          <div className="refresh" data-state={status}>
            <div className="market-facts">
              <span className="market-fact" title={t("行情来源：{0}", [provider])}>
                <Icon name="database" /><span className="sr-only">{t("行情来源：{0}", [provider])}</span><span aria-hidden="true">{provider}</span>
              </span>
              <span className="market-fact market-updated" title={t("最近拉取：") + updated}>
                <Icon name="clock" /><span className="sr-only">{t("最近拉取：")}</span>{updated}
              </span>
              {cadenceLabel && <span className="market-fact auto-refresh" title={cadenceLabel}>
                <Icon name="refresh-cw" /><span className="sr-only">{cadenceLabel}</span><span aria-hidden="true">{cadence}</span>
              </span>}
            </div>
            <div className="market-status">
              <span role="status">
                <Icon name={status === "success" ? "check" : status === "idle" ? "clock" : status === "fetching" ? "activity" : "circle-alert"} />
                <span>{status === "success" && count ? count : [stateLabel, count].filter(Boolean).join(" · ")}</span>
              </span>
              {onRefresh && snapshot?.retryable && <button type="button" className="text-action overview-retry" disabled={busy} onClick={() => onRefresh(true)}>{t("重试失败项")}</button>}
            </div>
          </div>
          {!rows.length ? <p className="overview-empty">{busy ? t("正在获取行情…") : status === "error" || status === "timeout" || status === "unavailable" ? t("行情暂不可用，请重试") : t("尚无行情数据")}</p>
            : <Suspense fallback={<p className="overview-empty" role="status">{t("行情卡片加载中…")}</p>}><MarketOverviewCards rows={rows} portfolio={portfolio} /></Suspense>}
          <details className="overview-source-note">
            <summary><Icon name="chevron-down" />{t("行情时间说明")}</summary>
            <p>{t("报价按源时间展示，可能延迟；历史日线回退单独标记。拉取时间不等于行情时间。")}</p>
          </details>
        </div>
        {children && <div className="overview-evidence">{children}</div>}
      </div>}
    </div>
  </aside>;
}
