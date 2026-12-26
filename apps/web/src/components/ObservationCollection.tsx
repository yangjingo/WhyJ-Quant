import { useText } from "../i18n";
import { useEffect, useId, useRef, useState } from "react";
import type { ObservationIndicatorPreview, ObservationJobRequest, ObservationJobView, WorkbenchClient } from "../client/contract";
import { fmt, groups, indicators, isDailyField, isInitialRsi, unitFor } from "../features/research-market/daily-indicators";
import { useIndicatorFilter } from "../features/research-market/IndicatorFilter";
import { IndicatorNote } from "../features/research-market/IndicatorNote";
import { ObservationIntraday } from "./ObservationIntraday";

type Dataset = "daily" | "daily-date" | "minute" | "factor" | "historical-minute-bars";
type Interval = "1m" | "5m" | "10m" | "15m" | "30m" | "60m";
export interface CollectionFields { dataset: Dataset; symbol: string; start: string; end: string; adjustment: "none" | "forward"; interval: Interval }
const day = 86_400_000;
const sessionKey = "whyj.observation-job.v1";
const pendingKey = "whyj.observation-start-pending.v1";
const stateEvent = "whyj-observation-state";

/** Date inputs represent Shanghai calendar dates, regardless of the browser's timezone. */
function shanghaiDay(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(`${value}T00:00:00+08:00`);
  return Number.isFinite(time) && new Date(time + 8 * 3_600_000).toISOString().slice(0, 10) === value ? time : NaN;
}
export function observationRequest(fields: CollectionFields): ObservationJobRequest | null {
  if (fields.dataset === "historical-minute-bars") {
    const start = shanghaiDay(fields.start), end = shanghaiDay(fields.end);
    if (!/^(?:6\d{5}\.SH|[03]\d{5}\.SZ|(?:4\d{5}|8(?!99)\d{5}|92\d{4})\.BJ)$/.test(fields.symbol) ||
      !Number.isFinite(start) || !Number.isFinite(end) || fields.start < "2010-01-01" ||
      end < start || end - start > 30 * day || fields.end >= todayShanghai()) return null;
    return { dataset: fields.dataset, symbol: fields.symbol, startDate: fields.start, endDate: fields.end };
  }
  if (fields.dataset === "daily-date") {
    const date = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001-01-01" || value > "9998-12-31") return NaN;
      const time = Date.parse(`${value}T00:00:00Z`);
      return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
    };
    const start = date(fields.start), end = date(fields.end);
    if (!/^\d{6}\.(SH|SZ|BJ)$/.test(fields.symbol) || !Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 365 * day) return null;
    return { dataset: "daily", timeMode: "trading-date", symbol: fields.symbol, startDate: fields.start, endDate: fields.end, adjustment: fields.adjustment };
  }
  const startTime = shanghaiDay(fields.start), endStart = shanghaiDay(fields.end);
  const endTime = endStart + day - 1;
  const max = fields.dataset === "minute" ? 31 : fields.dataset === "daily" ? 366 : 3660;
  if (!/^\d{6}\.(SH|SZ|BJ)$/.test(fields.symbol) || !Number.isFinite(startTime) || startTime <= 0
    || !Number.isFinite(endTime) || endStart < startTime || endTime - startTime > max * day) return null;
  const base = { symbol: fields.symbol, startTime, endTime };
  if (fields.dataset === "factor") return { ...base, dataset: "factor" };
  if (fields.dataset === "daily") return { ...base, dataset: "daily", adjustment: fields.adjustment };
  return { ...base, dataset: "minute", adjustment: fields.adjustment, interval: fields.interval };
}
function todayShanghai(): string { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
function readId(): string | null { try { return sessionStorage.getItem(sessionKey); } catch { return null; } }
function saveId(id: string | null) { try { if (id) sessionStorage.setItem(sessionKey, id); else sessionStorage.removeItem(sessionKey); } catch { /* session state is optional */ } }
function readPending(): boolean { try { return sessionStorage.getItem(pendingKey) === "1"; } catch { return false; } }
function savePending(value: boolean) { try { if (value) sessionStorage.setItem(pendingKey, "1"); else sessionStorage.removeItem(pendingKey); } catch { /* session state is optional */ } }

type PreviewState =
  | { status: "idle" | "loading" | "unsupported" | "failed" }
  | { status: "ready"; result: ObservationIndicatorPreview };
const indicatorLabels = { rsi6: "RSI 6", rsi14: "RSI 14", rsi24: "RSI 24", atr14: "ATR 14" } as const;
const indicatorKeys = Object.keys(indicatorLabels) as (keyof typeof indicatorLabels)[];

export function ObservationDailyValues({ values, fields, barCount, input, volumeUnit }: {
  values: Record<string, number | null>;
  fields: readonly string[];
  barCount?: number;
  input?: ObservationIndicatorPreview["input"];
  volumeUnit?: Parameters<typeof unitFor>[1];
}) {
  const t = useText();
  const id = useId();
  const [expanded, setExpanded] = useState<string | null>(null);
  const { controls, active, visible } = useIndicatorFilter(fields);
  const sections: { label: string; fields: string[] }[] = groups.map(group => ({
    label: group.label, fields: group.fields.filter(field => visible.has(field)),
  }));
  const other = fields.filter(field => visible.has(field) && !isDailyField(field));
  if (other.length) sections.push({ label: "其他指标", fields: other });
  return <div className="observation-indicator-groups">
    {controls}
    {sections.filter(group => group.fields.length).map((group, i) => <details key={group.label} open={active || i === 0}>
      <summary>{t(group.label)}</summary>
      <dl className="observation-daily-rows">
        {group.fields.map(field => {
          const raw = Object.hasOwn(values, field) ? values[field] : undefined;
          const value = raw === null || (raw !== undefined && Number.isFinite(raw)) ? raw : undefined;
          const known = isDailyField(field);
          const label = known ? t(indicators[field][0]) : field;
          const description = id + "-" + field;
          const isExpanded = expanded === field;
          return <div key={field}>
            <dt>{known && value !== undefined ? <button type="button" className="text-action" aria-expanded={isExpanded}
              aria-controls={description} onClick={() => setExpanded(isExpanded ? null : field)}>{label}</button> : label}</dt>
            <dd>
              <span>{value !== undefined ? fmt(value, known ? indicators[field][1] : "index") : t("未提供")}</span>
              <small>{known && t(unitFor(field, volumeUnit))} {isInitialRsi(field, value, barCount) && t("初始值")}</small>
              {known && value !== undefined && <div id={description} hidden={!isExpanded}>
                {isExpanded && <>
                  {input && <p className="supporting">{input.symbol} · {input.lastTradeDate} · {input.source} · {t(input.adjustment === "none" ? "未复权" : "前复权")}</p>}
                  <IndicatorNote field={field} value={value} barCount={barCount} volumeUnit={volumeUnit} />
                </>}
              </div>}
            </dd>
          </div>;
        })}
      </dl>
    </details>)}
    <p className="supporting">{t("— 表示窗口或输入不足。")}</p>
  </div>;
}

/** Present the latest values from the fixed archive selected by the preview request. */
export function ObservationIndicatorResult({ result }: { result: ObservationIndicatorPreview }) {
  const t = useText();
  const { daily, input, rows } = result;
  const latest = rows.at(-1)!;
  const formula = daily?.formula ?? result.formula;
  const values = daily?.rows.at(-1)?.values;
  const missing = daily ? groups.flatMap(group => group.fields.filter(field => !daily.fields.includes(field))) : [];

  return <>
    <h5>{t("日线指标预览 ")}{input.symbol}<time dateTime={latest.date}>{latest.date}</time></h5>
    <p className="supporting">{t("数据源 ")}{input.source} · {input.adjustment === "none" ? t("未复权") : t("前复权")} · {input.firstTradeDate}{t(" 至 ")}{input.lastTradeDate} · {rows.length}{t(" 条")}</p>
    <p className="supporting">{t("WhyJ 计算 · 公式 v")}{formula.version} · {t("归档修订")} <code>{result.archiveRef.revision.slice(0, 8)}…</code></p>
    <details className="observation-ref">
      <summary>{t("归档与公式")}</summary>
      <p className="supporting">{t("归档修订")} <code>{result.archiveRef.revision}</code></p>
      <p className="supporting">{t("公式版本")} {formula.version} · <code>{formula.revision}</code></p>
    </details>
    {missing.length > 0 && <p className="supporting">{t("本次未提供 {0}。", [missing.map(field => t(indicators[field][0])).join(", ")])}</p>}
    {values && daily ? <ObservationDailyValues values={values} fields={daily.fields} barCount={daily.rows.length} input={input} /> : <dl className="observation-indicator-values">
      {indicatorKeys.map(key => <div key={key}><dt>{indicatorLabels[key]}</dt><dd>{latest[key].toFixed(2)}</dd></div>)}
    </dl>}
    <p className="supporting">{t("指标从归档首日开始计算。历史覆盖和 K 线最终状态未知。")}</p>
  </>;
}

function ObservationIndicators({ read, archiveRef, request }: {
  read: WorkbenchClient["readObservationIndicators"];
  request: ObservationJobRequest;
  archiveRef: ObservationIndicatorPreview["archiveRef"];
}) {
  const t = useText();
  const [preview, setPreview] = useState<PreviewState>({ status: read ? "idle" : "unsupported" });
  const resultRegion = useRef<HTMLElement>(null);
  const entry = useRef<HTMLDivElement>(null);
  useEffect(() => {
    entry.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  useEffect(() => {
    if (preview.status === "ready") resultRegion.current?.focus();
  }, [preview.status]);
  const load = async () => {
    if (!read || preview.status === "loading") return;
    setPreview({ status: "loading" });
    try {
      const result = await read(archiveRef);
      const latest = result.rows.at(-1);
      if (result.archiveRef.version !== archiveRef.version || result.archiveRef.revision !== archiveRef.revision
        || !latest || !indicatorKeys.every(key => Number.isFinite(latest[key]))
        || request.dataset !== "daily" || !("timeMode" in request)
        || result.input.symbol !== request.symbol || result.input.adjustment !== request.adjustment
        || result.input.firstTradeDate !== result.rows[0]!.date || result.input.lastTradeDate !== latest.date
        || result.input.firstTradeDate < request.startDate || latest.date > request.endDate) throw new Error("Invalid indicator preview");
      if (result.daily) {
        const { fields, rows, producer } = result.daily;
        const day = rows.at(-1);
        if (producer !== "whyj" || day?.date !== latest.date || rows.length !== result.rows.length
          || rows.some((row, i) => row.date !== result.rows[i]!.date)
          || fields.length === 0 || new Set(fields).size !== fields.length
          || !fields.every(field => Object.hasOwn(day.values, field) && (day.values[field] === null || Number.isFinite(day.values[field])))) {
          throw new Error("Invalid daily indicator preview");
        }
      }
      setPreview({ status: "ready", result });
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      setPreview({ status: code === "METHOD_NOT_FOUND" || code === "UNAVAILABLE" ? "unsupported" : "failed" });
    }
  };
  if (preview.status === "ready") {
    return <section className="observation-indicators" ref={resultRegion} tabIndex={-1} aria-label={t("日线指标预览")}>
      <ObservationIndicatorResult result={preview.result} />
    </section>;
  }
  if (preview.status === "unsupported") return <p role="status" className="supporting">{t("当前服务版本不支持日线指标预览。")}</p>;
  return <div className="observation-indicators" ref={entry}>
    {preview.status === "failed" && <p role="alert" className="operation-feedback error-feedback">{t("无法读取指标预览，请核对日线归档后重试。")}</p>}
    <button type="button" className="action" disabled={preview.status === "loading"} onClick={() => void load()}>
      {preview.status === "loading" ? t("正在读取指标…") : preview.status === "failed" ? t("重试指标预览") : t("预览日线指标")}
    </button>
    {preview.status === "idle" && <span className="supporting">{t("仅预览本次归档，不重新采集。")}</span>}
    {preview.status === "loading" && <p role="status" className="supporting">{t("正在计算已归档日线。")}</p>}
  </div>;
}

export function ObservationCollection({ client }: { client: WorkbenchClient }) {
  const t = useText();
  const today = todayShanghai();
  const [fields, setFields] = useState<CollectionFields>({ dataset: "daily", symbol: "000001.SZ", start: today, end: today, adjustment: "none", interval: "1m" });
  const [jobId, setJobId] = useState<string | null>(readId);
  const [job, setJob] = useState<ObservationJobView | null>(null);
  const [problem, setProblem] = useState(() => readPending() ? t("无法确认此前任务是否已启动；请先核实，再手动允许重新采集。") : ""); const [busy, setBusy] = useState(false); const [unknownStart, setUnknownStart] = useState(readPending);
  const [refresh, setRefresh] = useState(0); const mounted = useRef(false); const generation = useRef(0);
  const supported = !!(client.startObservationJob && client.readObservationJob && client.cancelObservationJob);
  const patch = (update: Partial<CollectionFields>) => setFields(current => ({ ...current, ...update }));
  useEffect(() => {
    mounted.current = true;
    const changed = () => { const id = readId(); if (id) { setJobId(id); setUnknownStart(false); setProblem(""); setRefresh(v => v + 1); } };
    window.addEventListener(stateEvent, changed);
    return () => { mounted.current = false; generation.current++; window.removeEventListener(stateEvent, changed); };
  }, []);
  useEffect(() => {
    if (!jobId || !supported) return;
    let alive = true; let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const ticket = generation.current;
      try {
        const value = await client.readObservationJob!(jobId);
        if (!alive || ticket !== generation.current) return;
        setJob(value); setProblem("");
        if (value.status === "running") timer = setTimeout(() => void poll(), 1000);
      } catch (error) {
        if (!alive || ticket !== generation.current) return;
        const code = (error as { code?: string } | null)?.code;
        setProblem(code === "METHOD_NOT_FOUND" || code === "UNAVAILABLE" ? t("当前服务版本不支持行情采集。") : code === "OBSERVATION_JOB_NOT_FOUND" ? t("任务不存在或服务已重启；此前归档可能仍在本机。") : t("无法确认任务状态，任务可能仍在运行。请重新查询。空结果不代表完成。")) ;
      }
    };
    void poll(); return () => { alive = false; clearTimeout(timer); };
  }, [client, jobId, supported, refresh]);
  const running = job?.status === "running" || (!!jobId && !job);
  const savedRef = !busy && job?.id === jobId && job?.status === "archived" ? job.receipt?.ref : null;
  const previewRef = savedRef?.version === 2 ? savedRef : null;
  const minuteRef = savedRef?.version === 1 && "kind" in savedRef && savedRef.kind === "historical-minute-bars"
    ? { version: savedRef.version, kind: savedRef.kind, revision: savedRef.revision } as const
    : null;
  const request = observationRequest(fields);
  const start = async () => {
    if (!request || !client.startObservationJob || busy || running || unknownStart) return;
    setBusy(true); setProblem(""); savePending(true); const ticket = ++generation.current;
    try {
      const result = await client.startObservationJob(request);
      saveId(result.id); savePending(false); window.dispatchEvent(new Event(stateEvent));
      if (mounted.current && ticket === generation.current) { setJobId(result.id); setJob(result); setRefresh(v => v + 1); }
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (["METHOD_NOT_FOUND", "UNAVAILABLE", "OBSERVATION_BUSY", "INPUT_INVALID"].includes(code ?? "")) savePending(false);
      if (mounted.current && ticket === generation.current) {
        if (code === "METHOD_NOT_FOUND" || code === "UNAVAILABLE") setProblem(t("当前服务版本不支持行情采集。"));
        else if (code === "OBSERVATION_BUSY" || code === "INPUT_INVALID") setProblem(code === "OBSERVATION_BUSY" ? t("已有采集任务运行中，请稍后再试。") : request.dataset === "daily" && "timeMode" in request ? t("交易日采集参数无效，或当前服务版本不支持此模式。请检查参数并更新服务。") : t("采集参数无效，请检查后重试。"));
        else { setUnknownStart(true); setProblem(request.dataset === "daily" && "timeMode" in request ? t("无法确认交易日任务是否已启动；旧版服务可能不支持此模式。请先核实，再手动允许重新采集。") : t("无法确认任务是否已启动；任务可能仍在后台运行。请先核实，再手动允许重新采集。")); }
      }
    } finally { if (mounted.current && ticket === generation.current) setBusy(false); }
  };
  const cancel = async () => {
    if (!jobId || !client.cancelObservationJob || busy) return;
    setBusy(true); setProblem(""); const ticket = ++generation.current;
    try { const result = await client.cancelObservationJob(jobId); if (mounted.current && ticket === generation.current) { setJob(result); setRefresh(v => v + 1); } }
    catch { if (mounted.current && ticket === generation.current) setProblem(t("无法确认取消状态；任务可能仍在运行。请重新查询。")); }
    finally { if (mounted.current && ticket === generation.current) setBusy(false); }
  };
  const clear = () => { generation.current++; saveId(null); savePending(false); setJobId(null); setJob(null); setProblem(""); setUnknownStart(false); };
  return <div className="settings-group observation-collection">
    <h4>{t("行情采集")}</h4>
    <p className="supporting">{t("使用已保存的数据源采集单个 A 股标的。日期按上海时间解释；结果保存在本机，不代表完整历史或 TSP 同步。")}</p>
    {!supported ? <p role="status">{t("当前连接不支持行情采集，请更新并重新连接服务。")}</p> : <>
      <div className="data-source-grid">
        <label className="field-row">{t("数据类型")}<select aria-label={t("采集数据类型")} value={fields.dataset} disabled={running || busy} onChange={e => patch({ dataset: e.target.value as Dataset })}><option value="daily">{t("日 K（按时间）")}</option><option value="daily-date">{t("日 K（按交易日）")}</option><option value="minute">{t("分钟 K")}</option><option value="historical-minute-bars">{t("历史分时指标")}</option><option value="factor">{t("复权因子")}</option></select></label>
        <label className="field-row">{t("标的代码")}<input aria-label={t("采集标的代码")} value={fields.symbol} disabled={running || busy} placeholder="000001.SZ" onChange={e => patch({ symbol: e.target.value.toUpperCase() })} /></label>
        <label className="field-row">{t("开始日期")}<input aria-label={t("采集开始日期")} type="date" value={fields.start} disabled={running || busy} onChange={e => patch({ start: e.target.value })} /></label>
        <label className="field-row">{t("结束日期")}<input aria-label={t("采集结束日期")} type="date" value={fields.end} disabled={running || busy} onChange={e => patch({ end: e.target.value })} /></label>
        {fields.dataset === "minute" && <label className="field-row">{t("分钟周期")}<select aria-label={t("分钟周期")} value={fields.interval} disabled={running || busy} onChange={e => patch({ interval: e.target.value as Interval })}>{["1m", "5m", "10m", "15m", "30m", "60m"].map(value => <option key={value} value={value}>{value}</option>)}</select></label>}
        {fields.dataset !== "factor" && fields.dataset !== "historical-minute-bars" && <label className="field-row">{t("价格口径")}<select aria-label={t("采集价格口径")} value={fields.adjustment} disabled={running || busy} onChange={e => patch({ adjustment: e.target.value as "none" | "forward" })}><option value="none">{t("未复权")}</option><option value="forward">{t("前复权")}</option></select></label>}
      </div>
      <p className="supporting">{t("代码需包含交易所后缀；日线最多 366 天、分钟最多 31 天、因子最多 3660 天。实际权限和可用范围以返回结果为准。")}</p>
      {fields.dataset === "daily-date" && <p className="supporting">{t("交易日模式支持 TickFlow 和 Tushare；Tushare 仅支持未复权。较旧的服务可能无法处理此模式。")}</p>}
      {fields.dataset === "historical-minute-bars" && <p className="supporting">{t("历史分时使用 Tushare。采集日期须早于上海当天，窗口至多 31 天。")}</p>}
      {!request && <p className="operation-feedback error-feedback" role="status">{t("请检查标的代码和日期范围。")}</p>}
      <div className="data-source-actions"><button className="action primary-action" type="button" disabled={!request || running || busy || unknownStart} onClick={() => void start()}>{t("开始采集")}</button>
        {job?.status === "running" && <button className="action" type="button" disabled={busy || job.cancelRequested} onClick={() => void cancel()}>{job.cancelRequested ? t("正在取消…") : t("取消采集")}</button>}
        {jobId && problem && <button className="action" type="button" onClick={() => { setProblem(""); setRefresh(v => v + 1); }}>{t("重新查询")}</button>}
        {jobId && problem && <button className="text-action" type="button" onClick={clear}>{t("移除本页任务记录")}</button>}
        {unknownStart && <button className="text-action" type="button" onClick={() => { savePending(false); setUnknownStart(false); setProblem(""); }}>{t("我已核实，允许重新采集")}</button>}</div>
      {job && <div className="data-source-result" role="status" aria-live="polite"><strong>{({ running: job.cancelRequested ? t("正在取消，等待最终结果") : t("采集中"), archived: t("已保存观察数据"), empty: t("未返回数据"), failed: t("采集失败"), cancelled: t("已取消") } as const)[job.status]}</strong>
        <p>{job.request.symbol} · {({ daily: t("日 K"), minute: t("分钟 K"), factor: t("复权因子"), "daily-trading-limits": t("涨跌停价"), "historical-minute-bars": t("历史分时") } as const)[job.request.dataset]}{job.receipt && t(" · {0} · {1} 条 · 获取时间 {2}", [job.receipt.source, job.receipt.rowCount, job.receipt.observedAt])}</p>
        {job.receipt?.ref && <p className="supporting observation-ref">{t("归档引用（版本 ")}{job.receipt.ref.version}）：<code>{job.receipt.ref.revision}</code></p>}
        <p className="supporting">{t("状态仅保留在当前服务进程；关闭此面板不会取消任务。")}</p></div>}
      {previewRef && job && <ObservationIndicators key={`${jobId}:${previewRef.revision}`} archiveRef={previewRef}
        request={job.request} read={client.readObservationIndicators} />}
      {minuteRef && job?.request.dataset === "historical-minute-bars" && <ObservationIntraday key={`${jobId}:${minuteRef.revision}`}
        archiveRef={minuteRef} startDate={job.request.startDate} endDate={job.request.endDate} read={client.readObservationIntraday} />}
      {problem && <p className="operation-feedback error-feedback" role="alert">{problem}</p>}
    </>}
  </div>;
}
