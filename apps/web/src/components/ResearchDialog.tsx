import { useText } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type { ArtifactSummary, SavedResearch, SessionSnapshot, WorkbenchClient } from "../client/contract";
import { confidenceLabels, researchSummary } from "../presentation";
import { Dialog } from "./UI";
import { ThesisRecords } from "./ThesisReview";
import { FixedRecord, matchesRecord, sameVersion } from "./FixedRecord";
import { EvidenceCounts, type ChartViews } from "./Research";
import { ResearchMarkdown } from "./Markdown";
import { ResearchEvidence, type EvidenceTarget } from "./ResearchEvidence";

export type ResearchPage = "conclusion" | "evidence" | "report" | "records";
const labels = { conclusion: "结论与条件", evidence: "证据", report: "报告版本", records: "复核记录" };

export type ReportReturn = { artifact: ArtifactSummary; scrollTop: number; preview: boolean };

export function ResearchDialog({ page, setPage, snapshot, evidenceTarget, views, title, client, portfolio, refresh, onSave, onOpen, onReview, onClose, onPreview, restoreReport }: {
  page: ResearchPage; setPage(page: ResearchPage): void; snapshot: SessionSnapshot; evidenceTarget?: EvidenceTarget; views?: ChartViews; title: string; onClose(): void;
  client: WorkbenchClient; portfolio: string; refresh(): Promise<void>; onSave(): Promise<void>; onOpen(artifact: ArtifactSummary): Promise<SavedResearch>; onReview(artifact: ArtifactSummary, text: string): Promise<void>;
  restoreReport?: ReportReturn; onPreview?(target: ReportReturn): void;
}) {
  const t = useText();
  const pages: ResearchPage[] = ["conclusion", "evidence", "report"];
  if (client.readThesis && client.establishThesis && client.saveThesisReview) pages.push("records");
  const [writing, setWriting] = useState(false);
  const [source, setSource] = useState(restoreReport?.artifact.kind ? undefined : restoreReport?.artifact);
  // Keep native disclosure state and nested scroll positions only for this dialog.
  const [visitedRecords, setVisitedRecords] = useState(page === "records");
  const editingRecord = useRef(false);
  const [visitedEvidence, setVisitedEvidence] = useState(page === "evidence");
  const selectPage = (next: ResearchPage) => {
    if (writing) return;
    if (next === "records") setVisitedRecords(true);
    if (next === "evidence") setVisitedEvidence(true);
    setPage(next);
  };
  const [copied, setCopied] = useState("");
  const [compare, setCompare] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const feedbackElement = useRef<HTMLParagraphElement>(null);
  const [saved, setSaved] = useState<SavedResearch | null>(null);
  const [returnRow, setReturnRow] = useState(restoreReport);
  const rowButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (page !== "report" || saved || !returnRow) return;
    const button = rowButton.current;
    const panel = button?.closest(".research-content");
    if (button && panel) {
      panel.scrollTop = returnRow.scrollTop;
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest" });
    }
    setReturnRow(undefined);
  }, [page, saved, returnRow]);
  const backToList = () => { setSaved(null); setFeedback(null); };
  const [review, setReview] = useState<ArtifactSummary | null>(null);
  const [question, setQuestion] = useState("");
  useEffect(() => { if (feedback?.error) feedbackElement.current?.scrollIntoView({ block: "nearest" }); }, [feedback]);
  const perform = async (action: () => Promise<void>, success: string) => {
    if (pending) return;
    setPending(true); setFeedback(null);
    try { await action(); setFeedback({ error: false, text: success }); }
    catch (error) { setFeedback({ error: true, text: error instanceof Error ? error.message : t("操作未完成，请重新读取后再试。") }); }
    finally { setPending(false); }
  };
  const output = snapshot.output;
  const mixed = output.artifacts.some(item => item.id !== output.artifacts[0]?.id);
  const artifacts = mixed ? output.artifacts : [...output.artifacts].sort((a, b) => b.version - a.version);
  const openRecord = (artifact: ArtifactSummary, button: HTMLButtonElement) => {
    const scrollTop = button.closest(".research-content")?.scrollTop ?? 0;
    void perform(async () => {
      const record = await onOpen(artifact);
      if (!matchesRecord(record, artifact, snapshot.identity)) throw new Error(t("记录与所选报告版本不符，请重新读取。"));
      setReview(null);
      setReturnRow({ artifact, scrollTop, preview: false });
      // Inspecting another version must not retarget an unfinished baseline or review.
      if (!editingRecord.current) setSource(artifact);
      setSaved(record);
    }, t("已打开固定版本。"));
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([researchSummary(title, snapshot, t)], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "research-summary.md"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const close = () => { if (!writing) onClose(); };
  return <Dialog title={t("研究成果")} onClose={close} onCancel={page === "report" && saved ? backToList : close} className="research-dialog">
    <div className="research-context"><strong>{title}</strong><span>{page === "report" || page === "records" ? t("查看历史版本不会启动新的研究。") : t("当前会话的成果摘要")}</span></div>
    <div className="research-tabs" role="tablist" aria-label={t("研究成果分区")} onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const index = pages.indexOf(page);
      const next = event.key === "Home" ? 0 : event.key === "End" ? pages.length - 1 : (index + (event.key === "ArrowRight" ? 1 : pages.length - 1)) % pages.length;
      selectPage(pages[next]!);
      event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
    }}>{pages.map(item => <button key={item} id={"research-tab-" + item} role="tab" disabled={writing && page !== item} aria-selected={page === item} aria-controls="research-content" tabIndex={page === item ? 0 : -1} onClick={() => selectPage(item)}>{t(labels[item])}</button>)}</div>
    {visitedEvidence && <ResearchEvidence active={page === "evidence"} snapshot={snapshot} target={evidenceTarget} views={views} />}
    {visitedRecords && <ThesisRecords active={page === "records"} onEditing={value => { editingRecord.current = value; }} client={client} snapshot={snapshot} portfolio={portfolio} refresh={refresh}
      source={source} clearSource={() => setSource(undefined)} onBusy={setWriting}
      onReport={artifact => onPreview?.({ artifact, scrollTop: 0, preview: true })} />}
    {page !== "evidence" && page !== "records" && <section id="research-content" className="research-content" role="tabpanel" aria-labelledby={"research-tab-" + page} tabIndex={0}>
      {page === "conclusion" && <>
        <p className="eyebrow">{t("当前判断")}</p><div className="markdown-body"><ResearchMarkdown text={output.conclusion.statement ?? t("尚未提供研究结论。")} /></div>
        <div className="boundary"><h3>{t("继续观察的条件")}</h3><p>{output.conclusion.boundary ?? t("尚未提供观察条件。")}</p></div>
        <div className="research-facts"><span>{t("记录状态：")}{output.conclusion.settled ? t("结论已记录") : t("尚未完成")}</span><span>{t("模型置信度：")}{output.conclusion.confidence ? t(confidenceLabels[output.conclusion.confidence]) : t("未提供")}</span><EvidenceCounts snapshot={snapshot} /></div>
        <p className="notice">{t("记录状态和模型置信度不代表独立核验。请检查来源、日期和缺失证据后再作判断。")}</p>
      </>}
      {page === "report" && saved && <FixedRecord saved={saved} views={views} onCopy={setCopied} onBack={backToList}
        onPreview={onPreview && returnRow ? () => onPreview(returnRow) : undefined} />}
      {page === "report" && !saved && <>
        <div className="section-intro"><h3>{t("保留版本，方便以后再看")}</h3><p>{t("打开报告阅读保存的页面，或查看当时的对话记录。")}</p><button className="action" disabled={!client.save || pending || snapshot.state !== "settled" || !snapshot.identity.runId} onClick={() => void perform(onSave, t("报告版本已保存。"))}>{t("保存当前研究")}</button></div>
        {artifacts.map((artifact, index) => <article className="evidence-card" key={artifact.id + artifact.version + artifact.sha256}>
          <div className="evidence-heading"><h3>{artifact.title}</h3><span className="badge">v{artifact.version} · {artifact.sha256.slice(0, 8)}{!mixed && index === 0 ? t(" · 最新记录") : ""}</span></div>
          <p className="supporting">{artifact.createdAt}</p><details><summary>{t("文件校验标识 SHA-256")}</summary><code>{artifact.sha256}</code><button className="text-action" onClick={() => void navigator.clipboard.writeText(artifact.sha256).then(() => setCopied(t("校验标识已复制。")), () => setCopied(t("复制未完成，请展开后手动选择标识。")))}>{t("复制校验标识")}</button></details>
          <div className="report-actions">
            {onPreview && <button className="action primary-action" disabled={pending} ref={returnRow?.preview && sameVersion(returnRow.artifact, artifact) ? rowButton : undefined}
              onClick={event => onPreview({ artifact, scrollTop: event.currentTarget.closest(".research-content")?.scrollTop ?? 0, preview: true })}>{t("打开交互报告")}</button>}
            {!artifact.kind && <button className="text-action" disabled={!client.reload || pending} ref={returnRow && !returnRow.preview && sameVersion(returnRow.artifact, artifact) ? rowButton : undefined}
              onClick={event => openRecord(artifact, event.currentTarget)}>{t("查看记录")}</button>}
            {!artifact.kind && <button className="text-action" disabled={!client.review || pending} onClick={() => { setReview(artifact); setFeedback(null); }}>{t("新建独立研究")}</button>}
          </div>
        </article>)}
        {review && <section className="saved-report"><h3>{t("复核版本 v")}{review.version} · {review.sha256.slice(0, 8)}</h3><p className="supporting">{t("将从固定版本创建独立会话，并按你的问题开始新的研究。")}</p><label className="field-row">{t("复核问题")}<textarea aria-label={t("复核问题")} value={question} onChange={event => setQuestion(event.target.value)} rows={3} /></label><button className="action primary-action" disabled={pending || !question.trim()} onClick={() => void perform(async () => { await onReview(review, question); setReview(null); setQuestion(""); }, t("复核已提交；新会话会出现在会话列表中。"))}>{t("开始复核")}</button></section>}
        {artifacts.length > 1 && <><button className="text-action" aria-expanded={compare} onClick={() => setCompare(!compare)}>{mixed ? t("对照前两份报告的标识") : t("对照最近两个版本的标识")}</button>{compare && <div className="version-comparison"><div className="table-scroll" role="region" aria-label={t("版本标识对照")} tabIndex={0}><table><thead><tr><th>{t("字段")}</th>{artifacts.slice(0, 2).map(a => <th key={a.id + a.version + a.sha256}>v{a.version} · {a.sha256.slice(0, 8)}</th>)}</tr></thead><tbody><tr><th>{t("记录时间")}</th>{artifacts.slice(0, 2).map(a => <td key={a.id + a.version + a.sha256}>{a.createdAt}</td>)}</tr><tr><th>SHA-256</th>{artifacts.slice(0, 2).map(a => <td key={a.id + a.version + a.sha256}><code>{a.sha256}</code></td>)}</tr></tbody></table></div><p className="supporting">{t("这是版本元数据对照。哈希不同不说明市场或结论发生了什么变化；当前尚未提供报告正文对比。")}</p></div>}</>}
        {!artifacts.length && <div className="empty-state"><h3>{t("还没有保存的报告版本")}</h3><p>{t("结束一次对话不会自动生成不可变报告。")}</p></div>}
      </>}
      {page === "report" && feedback && <p ref={feedbackElement} className={feedback.error ? "operation-feedback error-feedback" : "operation-feedback"} role={feedback.error ? "alert" : "status"}>{t(feedback.text)}</p>}
    </section>}
    {page !== "records" && <footer className="research-footer"><span role="status">{copied || t("保留来源与缺失信息")}</span>{!(page === "report" && saved) && <button className="text-action" onClick={download}>{t("下载当前摘要 Markdown")}</button>}</footer>}
  </Dialog>;
}
