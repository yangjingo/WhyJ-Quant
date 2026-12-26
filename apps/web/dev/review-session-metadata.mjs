import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function exerciseSessionMetadata(page, { control, output, prefix = "session-metadata" }) {
  const exact = name => ({ name, exact: true });
  const button = name => page.getByRole("button", exact(name));
  const toggle = page.locator("#projectSwitch");
  const sidebar = page.locator("#projects");
  const input = page.locator("#input");
  const stats = async () => (await fetch(control + "/state")).json();
  const waitForTitles = async count => {
    const deadline = Date.now() + 8000;
    while ((await stats()).titleRequests < count && Date.now() < deadline) await delay(50);
    assert.equal((await stats()).titleRequests, count);
  };
  const shot = name => page.screenshot({ path: join(output, prefix + "-" + name + ".png"), animations: "disabled" });
  const send = async question => {
    await input.fill(question);
    await button("Send question").click();
    await page.locator(".turn-assistant[data-state=settled]").last().waitFor();
  };
  const openSidebar = async () => { if (!await sidebar.isVisible()) await toggle.click(); };
  const searchFor = async (query, title) => {
    await openSidebar();
    const search = sidebar.getByRole("textbox", exact("Search sessions"));
    if (!await search.isVisible()) await sidebar.getByRole("button", exact("Search sessions")).click();
    await search.fill(query);
    await sidebar.locator(".session-row").getByText(title, { exact: true }).waitFor();
    assert.equal(await sidebar.locator(".session-row").count(), 1);
    return sidebar.locator(".session-select").first();
  };
  const checkHeader = async (title, instruments) => {
    await page.waitForFunction(title => document.querySelector("#sessionTitle")?.textContent?.endsWith(title), title);
    const label = await toggle.getAttribute("aria-label");
    for (const instrument of instruments) assert.ok(label?.includes(instrument), label);
  };

  await button("New session").waitFor();
  const stockTitle = "Moutai valuation and ranges";
  const fundTitle = "Fund allocation and risk";
  await send("Could you check 600519?");
  await checkHeader(stockTitle, ["贵州茅台", "600519.SH"]);
  const stock = await searchFor("600519.sh", stockTitle);
  assert.match(await stock.innerText(), /贵州茅台.*600519\.SH/);
  assert.match(await toggle.locator(".project-code").innerText(), /贵州茅台.*600519\.SH/);
  await shot("stock-wide");
  await searchFor("贵州茅台", stockTitle);
  await waitForTitles(1);

  await button("New session").click();
  await checkHeader("New research", []);
  await send("Please examine 022364");
  await checkHeader(fundTitle, ["Sample Allocation Fund", "022364.OF"]);
  await waitForTitles(2);
  await input.fill("Unsent fund draft");
  await page.reload();
  await checkHeader(fundTitle, ["Sample Allocation Fund", "022364.OF"]);
  await input.waitFor();
  assert.equal(await input.inputValue(), "Unsent fund draft");
  await page.setViewportSize({ width: 390, height: 844 });
  await searchFor("Sample Allocation Fund", fundTitle);
  await shot("fund-narrow");
  const fromTitle = await searchFor("Moutai valuation", stockTitle);
  await fromTitle.press("Enter");
  await checkHeader(stockTitle, ["600519.SH"]);
  assert.equal(await sidebar.isVisible(), false);
  await (await searchFor("022364.of", fundTitle)).press("Enter");
  await checkHeader(fundTitle, ["022364.OF"]);
  assert.equal(await input.inputValue(), "Unsent fund draft");
  await waitForTitles(2);

  await button("New session").click();
  await checkHeader("New research", []);
  await send("Compare 600519.SH and 022364");
  await checkHeader("Compare stock and fund", ["600519.SH", "022364.OF"]);
  await waitForTitles(3);
  await button("New session").click();
  await checkHeader("New research", []);
  await send("Naming unavailable");
  await waitForTitles(4);
  await checkHeader("Naming unavailable", []);
  assert.equal(await toggle.locator(".project-code").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await shot("fallback-narrow");
  return { titleRequests: (await stats()).titleRequests, stock: true, fund: true, comparison: true, draftAndReload: true, fallback: true };
}

export async function captureSessionMetadata(browser, fixture, output) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 },
    recordVideo: { dir: join(output, "session-metadata-video") } });
  try {
    const page = await context.newPage();
    await page.goto(fixture.origin);
    const sessions = await exerciseSessionMetadata(page, { control: fixture.control, output });
    const { exerciseWatchlists } = await import("./review-watchlist.mjs");
    return { ...sessions, watchlists: await exerciseWatchlists(page, fixture.control, output) };
  } finally { await context.close(); }
}
