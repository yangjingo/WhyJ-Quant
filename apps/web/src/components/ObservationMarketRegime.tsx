import { useText, chineseText, type Translate } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type { EChartsType } from "echarts/core";
import type { ObservationMarketRegimePreview, ObservationRegimePhase, ObservationRegimeState, WorkbenchClient } from "../client/contract";

const states: Record<ObservationRegimeState, string> = { strong: "强势", lean_strong: "偏强", range: "震荡", lean_weak: "偏弱", weak: "弱势" };
const phases: Record<ObservationRegimePhase, string> = { ice: "冰点", ignite: "启动", rally: "主升", climax: "高潮", ebb: "退潮", repair: "修复" };
const percentileLabels: Record<string, string> = {
  height: "连板高度", firstBoardCount: "首板家数", twoOrMoreCount: "2 板及以上", promotionFraction: "晋级率",
  ladderCompletenessFraction: "梯队完整度",
};
const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
function regimeValues(t: Translate) {
  const show = (value: number | null | undefined, unit = "") => value == null ? t("暂无") : number.format(value) + unit;
  const pct = (value: number | null | undefined) => show(value == null ? null : value * 100, "%");
  return { show, pct };
}
const phaseLabel = (phase: ObservationRegimePhase | null | undefined) => phase ? phases[phase] : "暂无阶段";
const stateLabel = (state: ObservationRegimeState | null | undefined) => state ? states[state] : "暂无状态";

type Row = ObservationMarketRegimePreview["rows"][number];

function RegimeChart({ rows }: { rows: readonly Row[] }) {
  const t = useText();
  const region = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!region.current) return;
    const element = region.current;
    let active = true, observer: ResizeObserver | undefined, chart: EChartsType | undefined;
    void Promise.all([
      import("echarts/core").then(({ init, use }) => ({ init, use })),
      import("echarts/charts").then(({ LineChart }) => LineChart),
      import("echarts/components").then(({ GridComponent, LegendComponent, TooltipComponent }) => [
        GridComponent, LegendComponent, TooltipComponent,
      ]),
      import("echarts/renderers").then(({ CanvasRenderer }) => CanvasRenderer),
    ]).then(([engine, line, components, renderer]) => {
        if (!active) return;
        engine.use([line, ...components, renderer]);
        chart = engine.init(element);
        configureRegimeChart(chart, element, rows, t);
        observer = new ResizeObserver(() => chart?.resize());
        observer.observe(element);
      }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; observer?.disconnect(); chart?.dispose(); };
  }, [rows]);
  return failed ? <p role="status">{t("图表加载失败，仍可查看逐日指标。")}</p> :
    <div ref={region} className="observation-regime-chart" role="img" aria-label={t("状态评分和上涨、下跌家数的交易日趋势图")} />;
}

function configureRegimeChart(chart: EChartsType, element: HTMLElement, rows: readonly Row[], t: Translate = chineseText) {
  const style = getComputedStyle(element);
  const text = style.getPropertyValue("--muted").trim() || "#c0b8a4";
  const axis = style.getPropertyValue("--line").trim() || "#484137";
  const line = { type: "line" as const, connectNulls: false, symbolSize: 5 };
  chart.setOption({
    animation: false,
    color: ["#e2bb67", "#df7d78", "#79ba96"],
    grid: { top: 48, bottom: 30, left: 42, right: 45 },
    tooltip: { trigger: "axis", confine: true },
    legend: { textStyle: { color: text }, top: 4 },
    xAxis: { type: "category", data: rows.map(row => row.tradingDate),
      axisLabel: { color: text, hideOverlap: true, formatter: (date: string) => date.slice(5) } },
    yAxis: [
      { type: "value", min: 0, max: 100, axisLabel: { color: text }, splitLine: { lineStyle: { color: axis } } },
      { type: "value", min: 0, minInterval: 1, axisLabel: { color: text }, splitLine: { show: false } },
    ],
    series: [
      { ...line, name: t("状态评分"), data: rows.map(row => row.regime?.score ?? null) },
      { ...line, name: t("上涨家数"), yAxisIndex: 1, data: rows.map(row => row.daily?.breadth.advances ?? null) },
      { ...line, name: t("下跌家数"), yAxisIndex: 1, data: rows.map(row => row.daily?.breadth.declines ?? null) },
    ],
  });
}

function Values({ values }: { values: [string, string][] }) {
  return <dl className="observation-indicator-values">
    {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

function RegimeSession({ row }: { row: Row }) {
  const t = useText();
  const { show, pct } = regimeValues(t);
  const { regime, phase, phaseFutureFields, daily, ladder, market, benchmark, concepts } = row;
  const breadth = daily?.breadth, activity = daily?.activity, dimensions = regime?.dimensions;
  return <section aria-label={t("交易日指标")}>
    <h5>{t(stateLabel(regime?.state))} · {t(phaseLabel(phase))}</h5>
    {phaseFutureFields.length > 0 && <p className="supporting">{t("阶段判定使用了后续观测。")}</p>}
    {!market && <p role="status">{t("该交易日没有市场截面归档。")}</p>}
    <Values values={[
      [t("状态评分"), show(regime?.score)], [t("赚钱"), show(dimensions?.profit)], [t("投机"), show(dimensions?.speculation)],
      [t("抗跌"), show(dimensions?.resilience)], [t("趋势"), show(dimensions?.trend)], [t("基准涨跌"), show(benchmark?.returnPct, "%")],
      [t("上涨家数"), show(breadth?.advances)], [t("下跌家数"), show(breadth?.declines)], [t("涨跌比"), show(breadth?.advanceDeclineRatio)],
      [t("强势上涨占比"), pct(breadth?.strongAdvanceFraction)], [t("强势下跌占比"), pct(breadth?.strongDeclineFraction)],
      [t("MA20 上方占比"), pct(breadth?.aboveMa20Fraction)],
      [t("成交总额（元）"), show(activity?.totalAmountCny)], [t("单股成交均额（元）"), show(activity?.meanAmountCny)],
      [t("连板高度"), show(ladder?.height)], [t("首板家数"), show(ladder?.firstBoardCount)],
      [t("2 板及以上"), show(ladder?.twoOrMoreCount)], [t("3 板及以上"), show(ladder?.threeOrMoreCount)],
      [t("5 板及以上"), show(ladder?.fiveOrMoreCount)], [t("梯队完整度"), pct(ladder?.completeness)],
      [t("晋级率"), pct(ladder?.promotionFraction)], [t("封板率"), pct(ladder?.sealFraction)],
    ]} />
    {breadth && activity && <p className="supporting">{t("收益样本 ")}{breadth.observedReturns}/{breadth.matchedBars}
      {" · "}{t("成交额样本 ")}{activity.observedAmounts}/{activity.matchedBars}{t(" · MA20 样本 ")}{breadth.observedMa20}</p>}
    {daily?.exchange && <ul className="observation-regime-list">
      {([[t("涨停"), daily.exchange.limitUp], [t("跌停"), daily.exchange.limitDown], [t("炸板"), daily.exchange.brokenLimitUp]] as const)
        .map(([label, value]) => <li key={label}>{label} {show(value.count)}{t(" · 已观察到 ")}{value.observed}{t(" 起 · 覆盖 ")}{value.known}/{value.roster}</li>)}
    </ul>}
    {concepts && <div>
      <h5>{t("当日概念主线")}</h5>
      <p className="supporting">{t("板块归档覆盖 ")}{concepts.archivedGroups}/{concepts.catalogGroups}</p>
      {concepts.ranks === null ? <p>{t("暂无可计算排名。")}</p> : concepts.ranks.length === 0 ? <p>{t("该日没有概念入榜。")}</p> :
        <ol className="observation-regime-list">{concepts.ranks.map(rank => <li key={rank.name}>
          {rank.name} · {show(rank.score)}{t(" 分 · 最高 ")}{rank.maxBoards}{t(" 板 · ")}{rank.leaderSymbol ?? t("暂无领涨股")}
        </li>)}</ol>}
      <p className="supporting observation-ref">{t("概念目录 ")}<code>{concepts.catalogRef.revision}</code></p>
    </div>}
    {market && <p className="supporting observation-ref">{market.source}{t(" · 采集于 ")}{market.observedAt}{t(" · 市场截面 ")}<code>{market.ref.revision}</code></p>}
  </section>;
}

export function ObservationMarketRegimeResult({ result }: { result: ObservationMarketRegimePreview }) {
  const t = useText();
  const { show, pct } = regimeValues(t);
  const [date, setDate] = useState(result.rows.at(-1)?.tradingDate ?? "");
  const { summary, calendar, phase } = result;
  const selected = result.rows.find(row => row.tradingDate === date);
  const hasChart = result.rows.some(row => row.regime?.score != null || row.daily?.breadth.advances != null);
  return <section className="observation-indicators observation-regime-result" aria-label={t("市场状态回放结果")}>
    <h5>{t("市场状态回放结果")}</h5>
    <p className="supporting">{summary.window.start ?? t("暂无起始日")}{t(" 至 ")}{summary.window.end ?? t("暂无结束日")}
      {" · "}{t("已判定 ")}{summary.window.observedStates}/{summary.window.sessions}{t(" 日")}{" · "}{phase.mode === "causal" ? t("因果模式") : t("TSP 回溯模式")}</p>
    <p className="supporting">{t("完整计算日历 ")}{calendar.start ?? t("暂无")}{t(" 至 ")}{calendar.end ?? t("暂无")} · {calendar.sessions}{t(" 个交易日")}{" · "}{result.universe === "captured-market-roster" ? t("归档股票池") : t("排除已归档风险警示股票")}</p>
    {hasChart ? <RegimeChart rows={result.rows} /> : <p role="status">{t("当前窗口没有可绘制的状态或涨跌家数。")}</p>}
    <Values values={[
      [t("连续同态"), show(summary.momentum?.streak, t(" 日"))], [t("近五日评分斜率"), show(summary.momentum?.scoreSlope, t(" 分/日"))],
      [t("距上次观测弱势"), show(summary.momentum?.sessionsSinceLastObservedWeak, t(" 日"))],
      [t("状态切换"), show(summary.stateSwitches.count, t(" 次"))], [t("切换频率"), pct(summary.stateSwitches.fraction)],
      [t("当前阶段"), t(phaseLabel(summary.currentPhase?.phase))], [t("阶段持续"), show(summary.currentPhase?.streak, t(" 日"))],
      [t("该阶段平均持续"), show(summary.currentPhase?.averageDays, t(" 日"))], [t("该阶段最长持续"), show(summary.currentPhase?.maxDays, t(" 日"))],
    ]} />
    <details>
      <summary>{t("状态分布与阶段切换")}</summary>
      <ul className="observation-regime-list">{summary.distribution.map(item => <li key={item.state ?? "missing"}>
        {t(stateLabel(item.state))} · {item.days}{t(" 日 · ")}{show(item.pct, "%")}
      </li>)}</ul>
      <p className="supporting">{t("状态切换以 ")}{summary.stateSwitches.observedPairs}{t(" 对可比较的相邻交易日为分母。")}</p>
      {summary.currentPhase?.successors.length ? <ul className="observation-regime-list">{summary.currentPhase.successors.map(item =>
        <li key={item.phase ?? "missing"}>{t("后续 ")}{t(phaseLabel(item.phase))} · {item.transitions}{t(" 次 · ")}{show(item.pct, "%")}</li>)}</ul> : null}
    </details>
    <details>
      <summary>{t("最新梯队分位")}</summary>
      <ul className="observation-regime-list">{summary.latestPercentiles.map(item => <li key={item.field}>
        {t(percentileLabels[item.field] ?? item.field)}{t(" · 分位 ")}{show(item.percentilePct, "%")} · {item.observed}{t(" 个样本")}</li>)}</ul>
    </details>
    <details>
      <summary>{t("阶段区间与主导概念")}</summary>
      <div className="observation-regime-segments">{summary.segments.map(segment => <details key={segment.start}>
        <summary>{t(phaseLabel(segment.phase))} · {segment.start}{t(" 至 ")}{segment.end} · {segment.days}{t(" 日")}</summary>
        <Values values={[
          [t("平均高度"), show(segment.means.height.value)], [t("平均首板"), show(segment.means.firstBoardCount.value)],
          [t("平均 2 板及以上"), show(segment.means.twoOrMoreCount.value)], [t("平均晋级率"), pct(segment.means.promotionFraction.value)],
          [t("平均封板率"), pct(segment.means.sealFraction.value)],
        ]} />
        <p className="supporting">{t("晋级率有效 ")}{segment.means.promotionFraction.observed}{t(" 日 · 封板率有效 ")}{segment.means.sealFraction.observed}{t(" 日")}{" · "}{t("概念归档覆盖 ")}{segment.conceptDays}/{segment.days}{t(" 日")}</p>
        {segment.topConcepts.length > 0 && <ol className="observation-regime-list">{segment.topConcepts.map(concept =>
          <li key={concept.name}>{concept.name}{t(" · 前五 ")}{concept.topFiveDays}{t(" 日 · 累计 ")}{show(concept.scoreSum)}{t(" 分")}</li>)}</ol>}
      </details>)}</div>
    </details>
    {selected && <>
      <label className="field-row">{t("查看交易日")}<select value={date} onChange={event => setDate(event.target.value)}>
        {result.rows.map(row => <option key={row.tradingDate}>{row.tradingDate}</option>)}
      </select></label>
      <RegimeSession row={selected} />
    </>}
    <p className="supporting observation-ref">{t("WHYJ 摘要公式 v")}{summary.formula.version}{t(" · 清单修订 ")}<code>{result.manifestRef.revision}</code></p>
  </section>;
}

export function ObservationMarketRegime({ read }: { read: WorkbenchClient["readObservationMarketRegime"] }) {
  const t = useText();
  const [revision, setRevision] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ObservationMarketRegimePreview | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const valid = /^[a-f0-9]{64}$/.test(revision.trim());
  useEffect(() => {
    setBusy(false); setResult(null); setError("");
    return () => { generation.current++; };
  }, [read]);

  const load = async () => {
    if (!valid || !read || busy) return;
    const ticket = ++generation.current;
    setBusy(true); setError(""); setResult(null);
    try {
      const preview = await read({ version: 1, kind: "market-regime-manifest", revision: revision.trim() });
      if (ticket === generation.current) setResult(preview);
    } catch (cause) {
      if (ticket !== generation.current) return;
      const code = cause instanceof Error && "code" in cause ? cause.code : null;
      setError(code === "METHOD_NOT_FOUND" ? t("当前服务不支持市场状态回放，请更新并重新连接。") :
        cause instanceof Error ? cause.message : t("无法读取指定清单。"));
    } finally {
      if (ticket === generation.current) setBusy(false);
    }
  };

  return <div className="settings-group observation-regime" aria-busy={busy}>
    <h4>{t("市场状态回放")}</h4>
    {!read ? <p role="status">{t("当前服务不支持市场状态回放，请更新并重新连接。")}</p> : <>
      <label className="field-row">{t("市场状态清单修订")}<input value={revision} disabled={busy} placeholder={t("64 位 SHA-256")}
        onChange={event => { setRevision(event.currentTarget.value); setResult(null); setError(""); }} /></label>
      <p className="supporting">{t("填入 CLI 导入市场状态清单返回的修订号。")}</p>
      <button type="button" className="action" disabled={!valid || busy} onClick={() => void load()}>{busy ? t("正在回放…") : t("读取市场状态")}</button>
      {error && <p role="alert" className="operation-feedback error-feedback">{t(error)}</p>}
      {result && <ObservationMarketRegimeResult key={result.manifestRef.revision} result={result} />}
    </>}
  </div>;
}
