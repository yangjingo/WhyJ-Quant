import { isAIndexSymbol, isMarketSymbol, normalizeSymbol } from "../../market/symbols.ts";
import { overviewProviderSymbol, selectResearchPortfolio } from "../../runtime/workspace/overview.ts";
import { researchSelectionKey } from "../../runtime/research/active-portfolio.ts";
import { addSymbol, addSymbolToGroup, loadPanelPortfolio, savePanelPortfolio, type PanelPortfolioFile } from "../../storage/index.ts";
import type { SessionInstrument, WatchlistEdit, WatchlistReceipt, WatchlistSummary } from "../../types/workbench.ts";
import { WorkbenchError } from "./errors.ts";

/** A clean install gets a destination without writing a file until the first add. */
export function readWatchlist(): { data: PanelPortfolioFile; summary: WatchlistSummary } {
  const data = loadPanelPortfolio();
  const groups = data.groups.length ? data.groups : [{ id: "default", name: "Default" }];
  const active = groups.find(group => group.id === data.activeGroupId) ?? groups[0]!;
  return { data, summary: { revision: data.revision!, activeId: active.id, groups: groups.map(({ id, name }) => ({ id, name })) } };
}

const conflict = () => new WorkbenchError("REVISION_CONFLICT", "观察组已变化，请重新核对分组后再操作。", 409);
const ambiguous = () => new WorkbenchError("INPUT_INVALID", "标的身份不明确，请先在会话中核实完整代码和市场。");

/** A saved bare code can denote an open fund or an exchange security. Respect the provider's identity. */
function storedCode(data: PanelPortfolioFile, instrument: SessionInstrument) {
  const { code } = instrument;
  if (!isMarketSymbol(code) || normalizeSymbol(code) !== code || isAIndexSymbol(code)) throw ambiguous();
  const symbols = new Map(data.symbols.map(item => [item.code, item]));
  const candidates = new Set([...symbols.keys(), ...data.groups.flatMap(group => group.symbolCodes)]);
  const matches = [...candidates].filter(key => normalizeSymbol(overviewProviderSymbol(symbols.get(key) ?? { code: key, name: key })) === code);
  const bare = code.split(".")[0]!;
  if (matches.length > 1 || code.endsWith(".OF") && candidates.has(bare) && !symbols.get(bare)?.instrument) throw ambiguous();
  return matches[0] ?? code;
}

export function editWatchlist(input: WatchlistEdit, instruments: readonly SessionInstrument[], terminalBusy: boolean): WatchlistReceipt {
  const { data, summary } = readWatchlist();
  if (input.revision !== summary.revision || !summary.groups.some(group => group.id === input.groupId)) throw conflict();
  const added: string[] = [];
  let next = data;
  if (input.action === "select") {
    if (input.groupId !== summary.activeId) next = { ...data, activeGroupId: input.groupId };
  } else {
    if (!data.groups.length) next = { ...data, groups: [{ ...summary.groups[0]!, symbolCodes: data.symbols.map(item => item.code) }] };
    for (const code of input.codes) {
      const matches = instruments.filter(item => item.code === code);
      if (matches.length !== 1) throw ambiguous();
      const item = matches[0]!;
      const key = storedCode(next, item);
      if (next.groups.find(group => group.id === input.groupId)!.symbolCodes.includes(key)) continue;
      const withSymbol = addSymbol(next, key, item.name || code);
      if (withSymbol !== next) withSymbol.symbols.at(-1)!.instrument = item.kind;
      next = addSymbolToGroup(withSymbol, input.groupId, key);
      added.push(code);
    }
    if (!added.length) next = data;
  }
  if (terminalBusy && researchSelectionKey(selectResearchPortfolio(data)) !== researchSelectionKey(selectResearchPortfolio(next)))
    throw new WorkbenchError("RUN_ACTIVE", "终端正在研究当前观察组，请等待研究结束后再修改或切换。", 409);
  if (next !== data) {
    try { savePanelPortfolio(next); }
    catch (error) { if ((error as { code?: string }).code === "ESTORAGECONFLICT") throw conflict(); throw error; }
  }
  return { revision: next.revision!, added };
}
