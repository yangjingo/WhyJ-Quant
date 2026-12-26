import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPanelPortfolio, panelPortfolioPath, savePanelPortfolio } from "../../../storage/index.ts";
import { editWatchlist, readWatchlist } from "../watchlist.ts";
import { createWorkbenchService } from "../service.ts";

let root: string, previous: string | undefined;
beforeEach(() => {
  previous = process.env.OHQUANT_DIR;
  process.env.OHQUANT_DIR = root = mkdtempSync(join(tmpdir(), "whyj-watchlist-"));
});
afterEach(() => {
  if (previous === undefined) delete process.env.OHQUANT_DIR;
  else process.env.OHQUANT_DIR = previous;
  rmSync(root, { recursive: true, force: true });
});

const stock = { code: "600519.SH", kind: "security", name: "Confirmed stock" } as const;
const fund = { code: "022364.OF", kind: "fund", name: "Confirmed fund" } as const;
const add = () => {
  const { activeId, revision } = readWatchlist().summary;
  return { workspaceId: "w", sessionId: "s", expectedRevision: 1, action: "add" as const, groupId: activeId, revision, codes: [stock.code, fund.code] };
};

test("first read is passive, the first add is atomic and aliases preserve the saved identity", async () => {
  const input = add();
  expect(await Bun.file(panelPortfolioPath()).exists()).toBe(false);
  expect(() => editWatchlist(input, [stock], false)).toThrow("标的身份");
  expect(await Bun.file(panelPortfolioPath()).exists()).toBe(false);
  expect(editWatchlist(input, [stock, fund], false).added).toEqual(input.codes);
  const saved = loadPanelPortfolio();
  expect(saved.groups).toEqual([{ id: "default", name: "Default", symbolCodes: input.codes }]);
  expect(saved.symbols.map(item => item.instrument)).toEqual(["security", "fund"]);
  saved.symbols[0] = { code: "600519", name: "Original", added: "2022-05-04" };
  saved.symbols[1] = { code: "022364", name: "Fund", instrument: "fund", added: "2022-05-05" };
  saved.groups[0]!.symbolCodes = ["600519", "022364"];
  savePanelPortfolio(saved);
  const before = loadPanelPortfolio();
  expect(editWatchlist(add(), [stock, fund], true).added).toEqual([]);
  expect(loadPanelPortfolio()).toEqual(before);
  saved.symbols[1]!.instrument = undefined;
  savePanelPortfolio(saved);
  expect(() => editWatchlist(add(), [stock, fund], false)).toThrow("标的身份");
});

test("rapid A/B/A switches never reuse a shared symbol's price from the previous group", async () => {
  savePanelPortfolio({ updated: "", activeGroupId: "a", symbols: [{ code: "AAPL", name: "Apple", added: "" }],
    groups: ["a", "b"].map(id => ({ id, name: "Same name", symbolCodes: ["AAPL"] })) });
  const gates = [1, 2, 3].map(() => Promise.withResolvers<number>());
  let count = 0;
  const service = createWorkbenchService({ cwd: root, overview: { intervalMs: 0, quoteFetcher: async () => [],
    holdingFetcher: async entries => {
      const price = await gates[count++]!.promise;
      return entries.map(entry => ({ ...entry, price, pct: 1 }));
    } } });
  try {
    const client = service.client, { workspaceId } = await client.identity();
    const selected = async () => {
      const snapshot = await client.market();
      return [snapshot.watchlist?.activeId, snapshot.quotes.find(row => row.group === "watchlist")?.value];
    };
    const select = async (groupId: string) => client.editWatchlist!({ workspaceId, groupId, action: "select", revision: (await client.market()).watchlist!.revision });
    expect(await selected()).toEqual(["a", null]);
    gates[0]!.resolve(10); await Bun.sleep(0);
    expect(await selected()).toEqual(["a", 10]);
    await select("b");
    expect(await selected()).toEqual(["b", null]);
    await select("a");
    gates[2]!.resolve(30); await Bun.sleep(0);
    gates[1]!.resolve(20); await Bun.sleep(0);
    expect(await selected()).toEqual(["a", 30]);
  } finally { await service.close(); }
});
