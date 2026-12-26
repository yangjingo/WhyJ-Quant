import { useText } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReferenceCandidate, WorkbenchClient } from "../client/contract";
import { detect, replaceToken } from "../features/composer/editor.mjs";
import { canSubmitText } from "../presentation";
import { Icon } from "./UI";
import { RecoveryNotice, type RecoveryProps } from "./RecoveryNotice";

const descriptions: Record<string, string> = { config: "界面与连接设置", resume: "切换会话", clear: "新建研究", portfolio: "选择观察组", artifact: "报告与版本", evidence: "当前证据" };
export function Composer(props: {
  client: WorkbenchClient; sessionId: string; text: string; onText(text: string): void;
  running: boolean; disabled: boolean; sendKey: "enter" | "ctrl-enter"; recovery?: RecoveryProps; onSubmit(text: string): Promise<boolean>; onCancel(): void; onCommand(name: string): boolean;
}) {
  const t = useText();
  const input = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(props.text.length);
  const [choices, setChoices] = useState<readonly ReferenceCandidate[]>([]);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const [searching, setSearching] = useState(false);
  const generation = useRef(0);
  const composing = useRef(false);
  const blocked = !!props.recovery?.snapshot.recovery?.acknowledgementRequired;
  const recovering = !!props.recovery?.pending;
  const active = props.disabled ? undefined : detect(props.text, caret);
  const trigger = active?.trigger;
  const query = active?.query ?? "";
  const open = !!active && !dismissed;
  useEffect(() => { setFeedback(""); }, [props.running, props.disabled, blocked]);
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    let mounted = true;
    let width = -1;
    const resize = () => {
      if (!mounted) return;
      element.style.height = "44px";
      element.style.height = Math.max(44, Math.min(144, element.scrollHeight)) + "px";
    };
    resize();
    const observer = new ResizeObserver(entries => {
      const nextWidth = entries[0]?.contentRect.width;
      if (nextWidth !== width) { width = nextWidth ?? -1; resize(); }
    });
    observer.observe(element.parentElement!);
    void document.fonts.ready.then(resize);
    document.fonts.addEventListener("loadingdone", resize);
    return () => { mounted = false; observer.disconnect(); document.fonts.removeEventListener("loadingdone", resize); };
  }, [props.text]);
  useEffect(() => {
    const ticket = ++generation.current;
    setIndex(0); setChoices([]); setSearching(false);
    if (!open) return;
    if (trigger === "/") {
      setChoices(Object.keys(descriptions).filter(c => c.includes(query)).map(c => ({ id: c, label: "/" + c, token: "/" + c, kind: "file", description: descriptions[c]! })));
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      void props.client.references(props.sessionId, query).then(rows => {
        if (ticket === generation.current) { setChoices(rows); setSearching(false); }
      }, error => { if (ticket === generation.current) { setFeedback(error instanceof Error ? error.message : t("引用搜索失败")); setSearching(false); } });
    }, 80);
    return () => { clearTimeout(timer); generation.current++; };
  }, [props.client, props.sessionId, open, trigger, query, caret]);
  const complete = (choice: ReferenceCandidate) => {
    if (!active) return;
    const result = replaceToken(props.text, active, choice.token, choice.kind === "directory");
    props.onText(result.text); setCaret(result.caret); setDismissed(choice.kind !== "directory");
    requestAnimationFrame(() => {
      const element = input.current;
      // Completion must not override a newer edit or an explicit selection made before this frame.
      if (element?.value !== result.text || element.selectionStart !== element.selectionEnd) return;
      element.focus(); element.setSelectionRange(result.caret, result.caret);
    });
  };
  const send = async () => {
    if (props.disabled || recovering) return;
    if (props.running) { setFeedback("研究仍在进行，草稿已保留。停止请用右侧按钮或 Ctrl + G。"); return; }
    if (blocked) { setFeedback("请先核对上次中断的工具结果，草稿已保留。"); return; }
    if (!canSubmitText(props.text, props.running, props.disabled, pending, composing.current)) return;
    const text = props.text;
    if (text.trim().startsWith("/")) {
      if (props.onCommand(text.trim().slice(1))) props.onText("");
      else setFeedback("该命令需要 Host 支持，草稿已保留。");
      return;
    }
    setPending(true);
    try { await props.onSubmit(text); }
    finally { setPending(false); input.current?.focus(); }
  };
  const handleAction = (event: React.MouseEvent<HTMLButtonElement>) => {
    // A double-click may land on Stop after Send. A separate click must still stop immediately.
    if (event.detail > 1) { event.preventDefault(); return; }
    if (props.running) {
      event.preventDefault();
      props.onCancel();
      requestAnimationFrame(() => input.current?.focus());
    }
  };
  const hint = props.disabled && props.sessionId ? "草稿可编辑，重新连接后才能发送。" :
    feedback || (props.running && props.text ? "研究进行中，草稿尚未发送。" : "");
  return <form id="composer" className="composer" onSubmit={e => { e.preventDefault(); void send(); }}>
    {props.recovery && <RecoveryNotice key={props.recovery.snapshot.identity.runId} {...props.recovery}
      disabled={props.disabled || pending} focusDraft={() => input.current?.focus()} />}
    <div className="input-box"><div className="input-tools"><span aria-hidden="true" className="prompt">›</span></div>
      <div className="editor-wrap"><textarea ref={input} id="input" aria-label={t("研究问题")} value={props.text} rows={1}
        placeholder={props.disabled ? t("连接研究服务后开始提问") : t("提出研究问题，/ 界面操作")} spellCheck={false} disabled={props.disabled && !props.sessionId}
        aria-describedby={hint ? "composer-hint" : undefined}
        role="combobox" aria-autocomplete="list" aria-controls="suggestionList" aria-expanded={open} aria-activedescendant={open && choices[index] ? "choice-" + index : undefined}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onChange={e => { props.onText(e.target.value); setCaret(e.target.selectionStart); setDismissed(false); setFeedback(""); }}
        onSelect={e => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
          if (e.key === "Enter" && !e.shiftKey && e.repeat) { e.preventDefault(); return; }
          if (open && e.key === "Escape") { e.preventDefault(); setDismissed(true); return; }
          if (open && choices.length && ["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault(); setIndex((index + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length); return;
          }
          if (open && choices[index] && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey))) {
            e.preventDefault(); complete(choices[index]!); return;
          }
          if (e.key === "Enter" && !e.shiftKey && (props.sendKey === "enter" ? !e.ctrlKey && !e.metaKey : e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); }
        }} /></div>
      <div className="composer-actions"><button key={props.running ? "stop" : "send"} id="send" type={props.running ? "button" : "submit"} onClick={handleAction} className="icon-button send-button" disabled={props.disabled || blocked || recovering || pending || (!props.running && !props.text.trim())}
        aria-label={props.running ? t("停止生成") : t("发送问题")} title={props.running ? t("停止生成 · Ctrl + G") : (props.sendKey === "enter" ? t("发送 · Enter") : t("发送 · Ctrl/⌘ + Enter"))}><Icon name={props.running ? "square" : "corner-down-left"} /></button></div>
    </div>
    {open && <section id="cmdMenu" className="suggestion-panel" aria-label={t("输入候选")}>
      <div className="suggestion-header"><strong>{trigger === "/" ? t("命令") : t("文件 · 会话 · 证据")}</strong><small>{t("当前工作区")}</small></div>
      <div id="suggestionList" className="suggestion-list" role="listbox">
        {choices.map((choice, i) => <button type="button" role="option" id={"choice-" + i} aria-selected={index === i} key={choice.kind + choice.id} className="completion-row" onMouseDown={e => e.preventDefault()} onClick={() => complete(choice)}><span>{choice.label}</span><small>{trigger === "/" && choice.description ? t(choice.description) : choice.description}</small></button>)}
        {!choices.length && <p className="completion-empty" role="status">{searching ? t("正在查找引用…") : t("没有匹配的候选")}</p>}
      </div><div className="suggestion-footer">{t("↑ ↓ 选择 · Enter / Tab 确认 · Esc 收起")}</div>
    </section>}
    {hint && <div id="composer-hint" role="status" className="composer-feedback">{t(hint)}</div>}
  </form>;
}
