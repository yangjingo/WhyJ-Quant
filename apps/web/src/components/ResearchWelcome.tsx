import { useState } from "react";
import type { Preferences } from "../client/contract";
import { useText } from "../i18n";
import { Dialog } from "./UI";

export function ResearchWelcome({ preferences, offline, marketUnavailable, hasDraft, onSettings, onReconnect, onChoose }: {
  preferences: Preferences; offline: boolean; marketUnavailable: boolean; hasDraft: boolean;
  onSettings(page: "model" | "source"): void; onReconnect(): void; onChoose(text?: string): void;
}) {
  const t = useText();
  const [pending, setPending] = useState<string | null>(null);
  if (offline) return <div className="empty-state research-welcome">
    <h2>{t("研究服务已断开")}</h2>
    <p>{t("重新连接后可继续提问，草稿不会自动发送。")}</p>
    <button className="text-action" onClick={onReconnect}>{t("重试连接")}</button>
  </div>;

  const source = preferences.researchSources?.find(item => item.id === preferences.researchSource);
  // A Host may also use environment credentials. Never infer a successful or failed request from a saved name.
  const checkModel = !preferences.model.trim() || preferences.modelCredentialsConfigured === false;
  const checkSource = source?.requiresCredential && !source.credentialConfigured;
  const suggestions = [
    { label: t("用假设数据计算三种仓位情景"), text: t("请调用 calculate_position_scenarios：假设100股、成本每股10元、给定2026-10-23收盘12元、币种CNY，计算下跌10%、不变、上涨10%的盈亏。仅使用这些假设输入，不取实时行情，不作投资建议。") },
    { label: t("判断一次回撤，需要先收集哪些证据？"), text: t("我应该收集哪些证据，才能判断回撤结构？请区分必要数据、计算方法和还不能下的结论。") },
    { label: t("梳理一个可以验证的研究问题"), text: t("帮我把一个投资疑问整理成研究问题。请先询问研究对象、时间范围和我已有的材料，不预设结论。") },
  ];
  const choose = (text?: string) => { setPending(null); onChoose(text); };
  return <div className="empty-state research-welcome">
    <span className="eyebrow">{t("从一个明确的问题开始")}</span>
    <h2>{t("开始一份研究")}</h2>
    {checkModel ? <p>{t("可以先写下问题，发送前请确认模型配置。")} <button className="text-action" onClick={() => onSettings("model")}>{t("检查模型设置")}</button></p>
      : checkSource ? <p>{t("当前研究源需要凭据。你仍可用示例中的假设数据提问。")} <button className="text-action" onClick={() => onSettings("source")}>{t("检查数据源")}</button></p>
      : marketUnavailable ? <p>{t("行情概览暂不可用。可以先用假设数据提问，稍后重试行情。")}</p>
      : <p>{t("写下你想研究的标的和时间范围，或从下面的示例开始。")}</p>}
    <div className="starter-questions">
      {suggestions.map(item => <button key={item.label} onClick={() => hasDraft ? setPending(item.text) : choose(item.text)}>{item.label}<span aria-hidden="true">↗</span></button>)}
    </div>
    <p className="supporting">{t("示例只填入草稿，不会自动发送。")}</p>
    {pending && <Dialog className="draft-dialog" title={t("用示例替换草稿？")} onClose={() => choose()}>
      <div className="research-content">
        <p>{pending}</p>
        <div className="session-confirm-actions">
          <button className="action" onClick={() => choose()}>{t("取消")}</button>
          <button className="action primary-action" onClick={() => choose(pending)}>{t("替换草稿")}</button>
        </div>
      </div>
    </Dialog>}
  </div>;
}
