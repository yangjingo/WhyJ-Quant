import assert from "node:assert/strict";
import { join } from "node:path";
import { newChineseContext } from "./review-language-evidence.mjs";

const groups = { price: 4, averages: 10, oscillators: 9, volatility: 6, volume: 3, momentum: 5 };
const fieldValues = card => card.locator("[data-indicator]").evaluateAll(cells => Object.fromEntries(
  cells.map(cell => [cell.dataset.indicator, cell.textContent.trim()]),
));
const checkSize = async cards => {
  const boxes = await cards.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
  assert.ok(boxes.every(box => box.height === 328 && Math.abs(box.width - boxes[0].width) < 1));
  assert.ok(await cards.locator(".tsp-card-content").evaluateAll(panels => panels.every(panel => panel.scrollWidth <= panel.clientWidth + 1)));
  return boxes;
};
const checkFocusedRow = async icon => {
  const { focused, top, bottom } = await icon.evaluate(button => {
    const row = button.closest("tr").getBoundingClientRect();
    const viewport = button.closest(".tsp-card-content").getBoundingClientRect();
    return { focused: button === document.activeElement, top: row.top - viewport.top, bottom: viewport.bottom - row.bottom };
  });
  assert.ok(focused, "Canvas should focus the requested indicator");
  assert.ok(top >= -1 && bottom >= -1, `Focused row clipped: top ${top}, bottom ${bottom}`);
};

export async function captureTspDaily(browser, origin, output) {
  const desktop = await newChineseContext(browser, { viewport: { width: 1440, height: 1400 } });
  const phone = await newChineseContext(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const english = await browser.newContext({ locale: "en-US", viewport: { width: 1100, height: 844 } });
  const errors = [];
  const begin = async (context, prompt, newSession = "新建会话") => {
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.getByRole("button", { name: newSession, exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.id === "input" && document.querySelector("#input:enabled"));
    await page.locator("#input").fill(prompt);
    await page.locator("#send").click();
    return page;
  };
  const cardsFor = page => page.locator(".tsp-daily-cards").last().locator("[data-indicator-group]");
  const canvasFor = page => page.locator('#overview [data-card="tsp-daily"]');
  const canvasButton = card => card.locator('button[aria-controls="overview"]');
  try {
    const page = await begin(desktop, "请展示 600519.SH 的 TSP 日线指标");
    const cards = cardsFor(page);
    await cards.nth(5).waitFor();
    assert.equal(await page.locator("#send").getAttribute("type"), "button", "Cards must render during the reply");
    assert.deepEqual(await cards.evaluateAll(items => items.map(item => item.dataset.indicatorGroup)), Object.keys(groups));
    assert.deepEqual(await cards.evaluateAll(items => items.map(card => card.querySelectorAll("table [data-indicator]").length)), Object.values(groups));
    assert.equal(await cards.locator(".tsp-indicator-note").count(), 0);
    assert.match(await cards.nth(4).innerText(), /成交量单位/);
    const boxes = await checkSize(cards);
    assert.ok(boxes[0].x < boxes[1].x);
    await page.locator(".tsp-daily-cards").last().screenshot({ path: join(output, "tsp-daily-session-wide.png"), scale: "css" });

    const expected = await fieldValues(cards);
    const canvas = canvasFor(page);
    const verified = new Set();
    for (const [group, count] of Object.entries(groups)) {
      const card = cards.locator(`xpath=self::*[@data-indicator-group='${group}']`);
      assert.equal(await canvasButton(card).locator("use").getAttribute("href"), "assets/lucide.svg#panel-right");
      await canvasButton(card).click();
      await canvas.locator(`xpath=self::*[@data-indicator-group='${group}']`).waitFor();
      const values = await fieldValues(canvas);
      assert.equal(Object.keys(values).length, count);
      assert.deepEqual(await fieldValues(card), values);
      for (const selector of [".research-market-symbol", ".tsp-daily-evidence time"]) {
        assert.equal(await canvas.locator(selector).innerText(), await card.locator(selector).innerText());
      }
      for (const field of Object.keys(values)) {
        const icon = canvas.locator(`tr:has([data-indicator="${field}"]) button`);
        if (field === "prev_close") await icon.press("Enter");
        else await icon.click();
        const note = canvas.locator(".tsp-indicator-note:not([hidden])");
        await note.waitFor();
        assert.equal(await icon.getAttribute("aria-expanded"), "true");
        assert.match(await note.innerText(), /\p{Script=Han}.*单位/su);
        verified.add(field);
      }
      await checkSize(canvas);
    }
    assert.equal(verified.size, 37);
    await page.screenshot({ path: join(output, "tsp-daily-canvas-zh.png"), scale: "css" });
    await page.locator('#send[type="submit"]').waitFor();
    await page.reload();
    await cards.nth(5).waitFor();
    assert.deepEqual(await fieldValues(cards), expected);

    const search = page.getByRole("searchbox", { name: "搜索指标" }).last();
    await search.fill("RSI");
    assert.equal(await cards.count(), 1);
    assert.equal(await cards.locator("[data-indicator]").count(), 3);
    const jump = cards.getByRole("button", { name: "在画布查看RSI 14的口径" });
    await jump.press("Enter");
    const opened = canvas.getByRole("button", { name: "RSI 14 的说明" });
    await canvas.locator(".tsp-indicator-note:not([hidden])").waitFor();
    assert.equal(await opened.getAttribute("aria-expanded"), "true");
    await checkFocusedRow(opened);
    await page.screenshot({ path: join(output, "tsp-daily-direct.png"), scale: "css" });
    await page.keyboard.press("Escape");
    await canvas.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.classList.contains("indicator-jump"));
    assert.ok(await jump.evaluate(button => button === document.activeElement));
    assert.equal(await search.inputValue(), "RSI");
    await search.fill("no match");
    await page.getByText("没有匹配的指标", { exact: true }).last().waitFor();
    await page.getByRole("button", { name: "清除筛选" }).last().click();
    assert.deepEqual(await fieldValues(cards), expected);

    const narrow = await begin(phone, "TSP SHORT");
    const narrowCards = cardsFor(narrow);
    await narrowCards.nth(5).waitFor();
    assert.ok((await checkSize(narrowCards)).every((box, _, all) => box.x === all[0].x));
    const short = await fieldValues(narrowCards);
    assert.equal(short.ma60, "—");
    assert.equal(short.rsi_14, "0");
    const fromRow = narrowCards.getByRole("button", { name: "在画布查看ATR 14的口径" });
    await fromRow.tap();
    await canvasFor(narrow).locator(".tsp-indicator-note:not([hidden])").waitFor();
    const narrowIcon = canvasFor(narrow).getByRole("button", { name: "ATR 14 的说明" });
    assert.equal(await narrowIcon.getAttribute("aria-expanded"), "true");
    await checkFocusedRow(narrowIcon);
    await narrow.getByRole("button", { name: "返回对话", exact: true }).tap();
    await narrow.waitForFunction(() => document.activeElement?.classList.contains("indicator-jump"));
    assert.ok(await fromRow.evaluate(button => button === document.activeElement));
    await canvasButton(narrowCards.nth(4)).tap();
    const narrowCanvas = canvasFor(narrow);
    await narrowCanvas.getByRole("button", { name: "5 日量比 的说明", exact: true }).tap();
    assert.match(await narrowCanvas.locator(".tsp-indicator-note:not([hidden])").innerText(), /此前 5 条日线/);
    await checkSize(narrowCanvas);
    await narrow.screenshot({ path: join(output, "tsp-daily-canvas-narrow.png"), scale: "css" });
    const longNote = await begin(english, "TSP SHORT", "New session");
    await cardsFor(longNote).getByRole("button", { name: "Inspect RSI 14 in Canvas" }).press("Enter");
    await canvasFor(longNote).locator(".tsp-indicator-note:not([hidden])").waitFor();
    await checkFocusedRow(canvasFor(longNote).getByRole("button", { name: "Explain RSI 14" }));
    const unavailable = await begin(desktop, "TSP UNAVAILABLE");
    await unavailable.locator('[data-card="unavailable"]').waitFor();
    assert.match(await unavailable.locator('[data-card="unavailable"]').innerText(), /TSP 日线指标/);
    assert.deepEqual(errors, []);
    return { cards: 6, height: 328, chineseExplanations: verified.size, sessionReload: true, shortArchive: true, missingArchive: true };
  } finally {
    await Promise.all([desktop.close(), phone.close(), english.close()]);
  }
}
