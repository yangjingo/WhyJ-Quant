import { useText, type Language, type Translate } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type { ArtifactRequest, ArtifactSummary, OriginalReport, SavedResearch, WorkbenchClient } from "../client/contract";
import { matchesRecord, sameVersion } from "./FixedRecord";
import { observationRows, ResearchObservations } from "../features/research-market/Cards";

export function pinnedObservations(record: SavedResearch, artifact: ArtifactSummary, request: ArtifactRequest) {
  if (request.artifactId !== artifact.id || request.sha256 !== artifact.sha256 || !artifact.runId
    || record.artifact.runId !== artifact.runId || !matchesRecord(record, artifact, { ...request, runId: artifact.runId })
    || record.turns.at(-1)?.id !== artifact.runId + "-assistant") return [];
  return observationRows(record.turns.flatMap(turn => turn.role === "assistant" ? turn.activity ?? [] : []));
}

function DailyObservations({ client, request, artifact }: { client: WorkbenchClient; request: ArtifactRequest; artifact: ArtifactSummary }) {
  const t = useText();
  const [rows, setRows] = useState<ReturnType<typeof observationRows>>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!artifact.runId || !client.reload) { setRows([]); return; }
    let active = true;
    setFailed(false);
    void client.reload(request).then(record => {
      if (active) setRows(pinnedObservations(record, artifact, request));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [client, request.workspaceId, request.sessionId, request.artifactId, request.sha256, artifact.runId, retry]);
  if (failed) return <p className="report-preview-note">{t("本版逐日观察读取失败。")} <button className="text-action" onClick={() => setRetry(value => value + 1)}>{t("重新读取记录")}</button></p>;
  if (!rows?.length) return <p className="report-preview-note">{t(rows ? "本版没有可核验的逐日观察。" : "正在读取本版逐日观察…")}</p>;
  const dates = rows.map(row => row.date).sort();
  return <details className="report-observations">
    <summary>{t("逐日观察")} · {dates[0]}{dates[0] !== dates.at(-1) && " → " + dates.at(-1)} · {t("{0} 条", [rows.length])}</summary>
    <p className="supporting">{t("成交量 · 来源原始单位")}</p>
    <ResearchObservations rows={rows} />
  </details>;
}

function updateShellLanguage(frame: HTMLIFrameElement | null, language: Language, t: Translate) {
  frame?.contentWindow?.postMessage({
    type: "report-shell-language", language, title: t("隔离报告视图"), bodyTitle: t("报告正文"),
  }, location.origin);
}

/** The original is kept separately from the transformed, network-restricted preview. */
export function ReportView({ client, request, artifact, language, onClose, onVersions, onRecords }: {
  client: WorkbenchClient; request: ArtifactRequest; artifact: ArtifactSummary; language: Language; onClose(): void; onVersions?(): void; onRecords?(): void;
}) {
  const t = useText();
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [report, setReport] = useState<OriginalReport | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("正在读取并核验原始报告…");
  const [retry, setRetry] = useState(0);
  const [messageId] = useState(() => crypto.randomUUID());
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { updateShellLanguage(frame.current, language, t); }, [language, t]);
  useEffect(() => {
    let active = true;
    setReport(null); setError(""); setPreview("正在读取并核验原始报告…");
    if (!client.readReport) { setError("当前连接不支持原始报告读取，请连接支持该能力的 Host。"); return; }
    void client.readReport(request).then(value => {
      if (!active) return;
      if (!sameVersion(value.artifact, artifact) || value.artifact.runId !== artifact.runId) {
        setError("记录与所选报告版本不符，请重新读取。"); return;
      }
      setReport(value); setPreview(value.bytes ? "正在准备隔离交互视图…" : "此版本经过校验，但原始 HTML 内容为空。");
    }, failure => { if (active) setError(failure instanceof Error ? failure.message : "报告读取失败，原记录已保留。"); });
    return () => { active = false; };
  }, [client, request.workspaceId, request.sessionId, request.artifactId, request.sha256, retry]);
  useEffect(() => {
    const timeout = report?.bytes ? setTimeout(() => {
      setError("隔离预览加载超时。可重新读取，或下载已核验的原始报告。");
    }, 15_000) : undefined;
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== location.origin || event.data?.type !== "report-preview-status" || event.data.id !== messageId) return;
      if (["ready", "error", "blocked"].includes(event.data.status)) clearTimeout(timeout);
      if (event.data.status === "ready") setPreview("隔离交互预览 · 外部网络、弹窗和导航已限制");
      else if (["error", "blocked"].includes(event.data.status)) setError(typeof event.data.detail === "string" ? event.data.detail.slice(0, 500) : "报告预览不可用。");
    };
    window.addEventListener("message", receive); return () => { clearTimeout(timeout); window.removeEventListener("message", receive); };
  }, [messageId, report, retry]);
  const download = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([report.html], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${artifact.id}-${artifact.sha256.slice(0, 12)}.html`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const placeholder = error ? t("无法核验") : t("核验中");
  return <section className="report-view" aria-label={t("原始研究报告")}>
    <header className="report-view-header"><div><p className="eyebrow">{t("固定报告 · v")}{artifact.version} · {artifact.sha256.slice(0, 8)} · {artifact.createdAt}</p><h2 ref={heading} tabIndex={-1}>{artifact.title}</h2></div>
      <div className="report-actions">
        {onVersions && <button className="action" onClick={onVersions}>{t("返回版本列表")}</button>}
        {onRecords && <button className="action" onClick={onRecords}>{t("复核记录")}</button>}
        <button className="text-action" disabled={!report} onClick={download}>{t("下载原始 HTML")}</button>
        <button className="action" onClick={onClose}>{t("返回研究工作区")}</button>
      </div></header>
    {report && !artifact.kind && <DailyObservations client={client} request={request} artifact={artifact} />}
    <p className="supporting report-preview-note">{t("预览使用本地图表资源并限制外部访问；原始下载保留保存时的字节、脚本与外部引用。下载后打开原文件可能访问网络。")}</p>
    <details className="report-digests"><summary>{t("版本与内容校验")}</summary><dl><dt>{t("报告版本")}</dt><dd><code>{artifact.sha256}</code></dd><dt>HTML SHA-256</dt><dd><code>{report?.htmlSha256 ?? placeholder}</code></dd><dt>{t("原始大小")}</dt><dd>{report ? t("{0} 字节", [report.bytes.toLocaleString(language)]) : placeholder}</dd></dl></details>
    {error && <div className="connection-error" role="alert">{t(error)} <button onClick={() => setRetry(value => value + 1)}>{t("重新读取")}</button></div>}
    <p className="report-preview-status" role="status">{error ? t("预览未完成；原会话、草稿和研究运行保留。") : t(preview)}</p>
    {report && report.bytes > 0 && <iframe key={retry} ref={frame} className="report-frame" title={t("隔离交互报告")} src="./assets/report-shell.html" referrerPolicy="no-referrer"
      onLoad={() => {
        updateShellLanguage(frame.current, language, t);
        frame.current?.contentWindow?.postMessage({ type: "render-report", id: messageId, html: report.html }, location.origin);
      }} />}
    {report?.bytes === 0 && <div className="empty-state"><h3>{t("报告内容为空")}</h3><p>{t("这是已保存的空文件，不是新的报告或读取错误。")}</p></div>}
  </section>;
}
