import { useText } from "../i18n";
import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";

export function Icon({ name }: { name: string }) {
  return <svg className="ui-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><use href={"assets/lucide.svg#" + name} /></svg>;
}
export function IconButton({ name, label, expanded, controls, onClick, className, disabled }: { name: string; label: string; expanded?: boolean; controls?: string; onClick(event: MouseEvent<HTMLButtonElement>): void; className?: string; disabled?: boolean }) {
  return <button type="button" className={className ? "icon-button " + className : "icon-button"} aria-label={label} title={label} aria-expanded={expanded} aria-controls={controls} disabled={disabled} onClick={onClick}><Icon name={name} /></button>;
}
export function Dialog({ title, onClose, onCancel = onClose, children, className = "" }: { title: string; onClose(): void; onCancel?(): void; children: ReactNode; className?: string }) {
  const t = useText();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus(); };
  }, []);
  return <dialog id="modal" ref={dialog} className={"app-dialog " + className} aria-labelledby="modalTitle" onCancel={event => { event.preventDefault(); onCancel(); }}>
    <header className="modal-header"><h2 id="modalTitle">{title}</h2><IconButton name="x" label={t("关闭窗口")} onClick={onClose} /></header>{children}
  </dialog>;
}
