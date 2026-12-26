import { useRef, useState } from "react";
import { useText } from "../../i18n";
import { groups, indicators, isDailyField } from "./daily-indicators";

const normalize = (text: string) => text.toLowerCase().replace(/[\s_]+/g, "");

/** Filter only the fields already returned for this archive. Never read or calculate data here. */
export function useIndicatorFilter(fields: readonly string[]) {
  const t = useText();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const needle = normalize(query);
  const options = groups.filter(item => item.fields.some(key => fields.includes(key)));
  const selected = options.find(item => item.id === group);
  const allowed = new Set<string>(selected?.fields ?? fields);
  const visible = new Set(fields.filter(key => {
    if (!allowed.has(key)) return false;
    if (!needle || normalize(key).includes(needle)) return true;
    if (!isDailyField(key)) return false;
    const label = indicators[key][0];
    return normalize(label).includes(needle) || normalize(t(label)).includes(needle);
  }));
  const active = !!needle || !!group;
  const controls = <div className="indicator-filter" role="group" aria-label={t("筛选日线指标")}>
    <input ref={search} type="search" aria-label={t("搜索指标")} placeholder={t("搜索指标，如 RSI 或均量")}
      value={query} onChange={event => setQuery(event.target.value)} />
    <select aria-label={t("指标分组")} value={group} onChange={event => setGroup(event.target.value)}>
      <option value="">{t("全部分组")}</option>
      {options.map(item => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
    </select>
    <span role="status" className="supporting">{visible.size ? t("{0} / {1} 项", [visible.size, fields.length]) : t("没有匹配的指标")}</span>
    {active && <button type="button" className="text-action" onClick={() => {
      setQuery(""); setGroup(""); search.current?.focus();
    }}>{t("清除筛选")}</button>}
  </div>;
  return { active, controls, visible };
}
