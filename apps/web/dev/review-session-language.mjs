import assert from "node:assert/strict";
import { join } from "node:path";
import { createServer } from "vite";

// CI collects this development-only page alongside the production Host captures.
async function captureGallery(browser, output) {
  const server = await createServer({ root: join(import.meta.dirname, ".."), server: { host: "127.0.0.1", port: 0 } });
  try {
    await server.listen();
    const page = await browser.newPage({ hasTouch: true });
    await page.goto(server.resolvedUrls.local[0] + "dev/session-chart-gallery.html");
    await page.getByRole("img", { name: "Trading-window radar chart" }).waitFor();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const [label, bars] of [["Daily", 90], ["Weekly", 18], ["Monthly", 5]]) {
        await page.getByRole("button", { name: label, exact: true }).press("Enter");
        await page.getByRole("img", { name: label + " candlesticks" }).waitFor();
        await page.getByText(bars + " " + label.toLowerCase() + " bars").waitFor();
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
        await page.screenshot({ path: join(output, `gallery-${width}-${label}.png`), fullPage: true });
      }
    }
    const plot = page.getByRole("img", { name: "Monthly candlesticks" });
    await plot.locator(":scope > svg").tap({ position: { x: 5, y: 15 } });
    assert.match(await plot.locator("output").innerText(), /2026-06-30/);
    await page.screenshot({ path: join(output, "gallery-touch-inspection.png") });
    for (const [language, width] of [["zh-CN", 1440], ["en", 390]]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(server.resolvedUrls.local[0] + "dev/session-chart-gallery.html?data=" + language);
      const plots = page.locator(".market-plot");
      await plots.nth(3).waitFor();
      for (const [i, plot] of (await plots.all()).entries()) {
        await plot.press("ArrowRight");
        assert.ok(await plot.locator("output").innerText());
        if (i === 2) {
          await plot.press("ArrowRight");
          assert.match(await plot.locator("output").innerText(), /09:15:30/);
        }
      }
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.body.clientWidth));
      await page.screenshot({ path: join(output, "data-plots-" + language + ".png"), fullPage: true });
    }
    await page.close();
  } finally {
    await server.close();
  }
}

export async function captureSessionLanguages(browser, origin, output) {
  const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    const exact = name => ({ name, exact: true });
    const screenshot = name => page.screenshot({ path: join(output, name + ".png"), animations: "disabled" });
    const accentLine = async plot => {
      // Check the visible plot, regardless of how the renderer draws it.
      const image = await plot.screenshot({ animations: "disabled" });
      const painted = await page.evaluate(async png => {
        const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
        const { width, height } = bitmap;
        const context = new OffscreenCanvas(width, height).getContext("2d");
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = context.getImageData(0, 0, width, height).data;
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index + 3] > 192 && Math.abs(pixels[index] - 201) <= 6
            && Math.abs(pixels[index + 1] - 154) <= 7 && Math.abs(pixels[index + 2] - 46) <= 8) return true;
        }
        return false;
      }, new Uint8Array(image));
      assert.ok(painted, "Expected a visible gold close line");
    };
    const workspaceDetails = async (chart, labels, file, { pointer = false, checkOutsideControls = false } = {}) => {
      const open = chart.getByRole("button", exact(labels.expand));
      await open.waitFor();
      const markup = await open.evaluate(button => {
        const icon = button.querySelector("svg");
        return [icon.querySelector("use")?.getAttribute("href")?.split("#").at(-1), getComputedStyle(icon).strokeWidth];
      });
      assert.deepEqual(markup, ["maximize-2", "1px"]);
      if (pointer) {
        await open.hover();
        await page.mouse.down();
      } else {
        await page.keyboard.press("Tab");
        await open.focus();
      }
      const emphasis = await open.evaluate(button => ({
        outlined: getComputedStyle(button).outlineStyle !== "none",
        border: getComputedStyle(button).borderTopWidth,
        color: getComputedStyle(button.querySelector("svg")).color,
      }));
      const before = await page.locator("#stream").evaluate(node => node.scrollTop);
      if (pointer) await page.mouse.up();
      assert.deepEqual(emphasis, { outlined: false, border: "0px", color: "rgb(201, 154, 46)" });
      if (!pointer) await open.press("Enter");
      const detail = page.getByRole("region", exact(labels.title));
      await detail.waitFor();
      const collapse = detail.getByRole("button", exact(labels.collapse));
      assert.equal(await collapse.locator("use").getAttribute("href"), "assets/lucide.svg#minimize-2");
      const table = detail.getByRole("table");
      const plot = detail.getByRole("img", exact(labels.plot));
      await plot.waitFor();
      assert.equal(await table.count(), 0);
      if (labels.plot === "Daily close trend") {
        await accentLine(plot);
        await screenshot(pointer ? "session-workspace-line-narrow" : "session-workspace-line-en");
      }
      const geometry = await detail.evaluate(node => {
        const area = node.parentElement.getBoundingClientRect(), box = node.getBoundingClientRect();
        return { width: box.width, height: box.height, exactFit: ["top", "left", "right", "bottom"].every(edge => Math.abs(area[edge] - box[edge]) <= 1) };
      });
      assert.equal(geometry.exactFit, true);
      assert.ok(geometry.width > 0 && geometry.height < await page.evaluate(() => innerHeight));
      if (checkOutsideControls) {
        await page.getByRole("button", exact("Interface settings")).click();
        await page.getByLabel("Language", { exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await detail.waitFor();
        const composer = page.locator("#input");
        const draft = await composer.inputValue();
        await composer.fill("Draft while the workspace view is open");
        assert.equal(await detail.isVisible(), true);
        await composer.fill(draft);
      }
      await detail.getByRole("button", exact(labels.table)).click();
      assert.equal(await table.locator("tbody tr").count(), 12);
      assert.equal(await table.locator("tbody tr").first().locator("time").innerText(), "2026-06-01");
      if (pointer) {
        const scrolls = await detail.getByRole("region").evaluate(region => {
          region.scrollLeft = region.scrollWidth;
          const scrolled = region.scrollLeft > 0;
          region.scrollLeft = 0;
          return scrolled;
        });
        assert.equal(scrolls, true);
      }
      await screenshot(file);
      if (checkOutsideControls) {
        const line = detail.getByRole("button", exact("Line"));
        await line.click();
        assert.equal(await line.getAttribute("aria-pressed"), "true");
        await accentLine(detail.getByRole("img", exact("Daily close trend")));
        assert.equal(await table.count(), 0);
      }
      if (pointer) await collapse.click();
      else await page.keyboard.press("Escape");
      await detail.waitFor({ state: "hidden" });
      await page.waitForFunction(button => document.activeElement === button, await open.elementHandle());
      assert.ok(Math.abs(await page.locator("#stream").evaluate(node => node.scrollTop) - before) <= 2);
    };
    const input = page.locator("#input");
    const stream = page.locator("#stream");
    const badge = page.locator(".run-badge");
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.locator("#input:enabled").waitFor();
    const empty = page.getByRole("heading", exact("Start your research"));
    if (!await empty.isVisible()) await page.getByRole("button", exact("New session")).click();
    await empty.waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    const brand = await page.locator("#app > header > .brand > span").evaluate(node => getComputedStyle(node).color);
    const settingsButton = page.getByRole("button", exact("Interface settings"));
    const settingsStroke = () => settingsButton.locator("svg").evaluate(node => getComputedStyle(node).stroke);
    assert.equal(brand, "rgb(201, 154, 46)");
    const idleStroke = "rgb(143, 138, 123)";
    assert.equal(await settingsStroke(), idleStroke);
    await settingsButton.hover();
    assert.equal(await settingsStroke(), idleStroke);
    await page.mouse.down();
    const pressedStroke = await settingsStroke();
    await page.mouse.up();
    assert.equal(pressedStroke, brand);
    await page.getByLabel("Language", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await screenshot("session-en-empty");
    const sessionSwitch = page.locator("#projectSwitch");
    await sessionSwitch.click();
    const sessionName = page.locator("#projects .session-row.active .session-select strong");
    const textColor = locator => locator.evaluate(node => getComputedStyle(node).color);
    assert.equal(await textColor(sessionSwitch.locator(".project-name")), "rgb(213, 216, 222)");
    assert.equal(await textColor(sessionName), "rgb(213, 216, 222)");
    await screenshot("session-list-reading-color");
    await sessionSwitch.click();
    const watchItem = page.locator("#overview [data-quote-tooltip]").first();
    const watchRow = watchItem.locator(".quote-row");
    const watchDetail = watchItem.locator(".quote-meta");
    await watchRow.waitFor();
    assert.equal(await watchDetail.isVisible(), false);
    assert.equal(await watchRow.getAttribute("aria-describedby"), await watchDetail.getAttribute("id"));
    const watchHeight = await watchItem.evaluate(item => item.offsetHeight);
    await watchRow.hover();
    await watchDetail.waitFor({ state: "visible" });
    assert.match(await watchDetail.innerText(), /Data date/);
    assert.equal(await watchItem.evaluate(item => item.offsetHeight), watchHeight);
    await screenshot("canvas-watchlist-hover");
    await page.mouse.move(24, 16);
    await watchDetail.waitFor({ state: "hidden" });
    await page.keyboard.press("Tab");
    await watchRow.focus();
    await watchDetail.waitFor({ state: "visible" });
    await page.keyboard.press("Tab");
    await watchDetail.waitFor({ state: "hidden" });
    const question = "验收长回复 · Keep this question as written";
    await input.fill(question);
    await page.getByRole("button", exact("Send question")).click();
    const panel = page.locator(".session-observations").last();
    const chart = page.locator('.research-market-card[data-pane="session"][data-card="history"]').first();
    await panel.getByRole("heading", { name: /Daily observations/ }).waitFor();
    assert.equal(await badge.getAttribute("title"), "Research in progress");
    await chart.getByRole("button", exact("Open in Canvas")).click();
    const canvas = page.getByRole("complementary", exact("Research Canvas"));
    await canvas.getByRole("region", exact("Historical prices")).waitFor();
    await canvas.getByRole("button", exact("Candlestick")).click();
    assert.equal(await chart.getByRole("button", exact("Candlestick")).getAttribute("aria-pressed"), "true");
    await canvas.getByRole("img", exact("Daily candlestick chart")).waitFor();
    assert.equal(await badge.getAttribute("data-state"), "running");
    await screenshot("session-canvas-shared-chart");
    await canvas.getByRole("button", exact("Line")).click();
    assert.equal(await chart.getByRole("button", exact("Line")).getAttribute("aria-pressed"), "true");
    await canvas.getByRole("button", exact("Back to Market Overview")).click();
    await page.locator(".run-badge[data-state=settled]").waitFor();
    const turn = page.locator(".turn-assistant").last();
    const content = (await turn.locator(".answer .markdown-body").allInnerTexts()).join("");
    assert.match(content, /本地合成档案/);
    await page.getByRole("button", exact("Copy answer")).waitFor();
    const history = turn.locator("details.tool-history");
    const historyToggle = history.locator(":scope > summary");
    assert.equal(await history.getAttribute("open"), null);
    await historyToggle.click();
    const record = history.locator(".tool-record").first();
    assert.equal(await record.locator(".tool-outcome, .tool-excerpt").count(), 0);
    assert.equal(await record.getAttribute("data-state"), "completed");
    assert.equal(await chart.locator(".research-market-symbol").innerText(), "600519.SH");
    assert.match(await chart.locator(".research-market-range").innerText(), /12 trading days/);
    assert.match(await chart.locator(".research-market-source").last().innerText(), /akshare/i);
    const daily = chart.locator(".research-price-table tbody tr");
    assert.equal(await daily.count(), 12);
    assert.equal(await daily.last().locator("time").textContent(), "2026-06-16");
    assert.equal(await daily.last().locator("td").nth(3).textContent(), "1,407.19");
    const details = record.getByText("Call details", { exact: true });
    const raw = record.locator(".tool-result pre");
    assert.equal(await raw.isVisible(), false);
    await historyToggle.evaluate(node => node.scrollIntoView({ block: "start" }));
    await screenshot("session-tool-record");
    await details.click();
    await record.getByText("Input summary", { exact: true }).waitFor();
    await raw.waitFor();
    assert.match(await raw.innerText(), /Daily bars\s+600519\.SH/);
    await screenshot("session-tool-details");
    await details.click();
    await historyToggle.click();
    const plot = chart.getByRole("img", exact("Daily close trend"));
    await accentLine(plot);
    const readout = plot.locator("output");
    await plot.locator(":scope > svg").hover({ position: { x: 1, y: 8 } });
    assert.equal(await readout.innerText(), "2026-06-01 · Close 1,400");
    await plot.press("ArrowLeft");
    assert.equal(await readout.innerText(), "2026-06-16 · Close 1,407.19");
    await screenshot("session-price-keyboard");
    await plot.press("ArrowRight");
    assert.equal(await readout.innerText(), "2026-06-01 · Close 1,400");
    const englishDetails = { expand: "Expand price view", collapse: "Collapse price view", title: "Price details · 600519.SH", plot: "Daily close trend", table: "Table" };
    await workspaceDetails(chart, englishDetails, "session-workspace-table-en", { checkOutsideControls: true });
    await chart.getByRole("button", exact("Candlestick")).click();
    await panel.getByText("Collection rules", { exact: true }).click();
    await page.getByText("Match records by instrument, trading date, source, and price basis. Update each record with the latest result.", { exact: true }).waitFor();
    const observations = panel.locator("tbody tr");
    assert.equal(await observations.count(), 35);
    const row = observations.first();
    assert.deepEqual(await row.locator("th,td").allTextContents(), ["2026-06-01", "600519.SH", "1,400", "34,000", "akshare · Unadjusted"]);
    assert.deepEqual(await observations.nth(33).locator("th,td").allTextContents(), ["2026-07-16", "600519.SH", "1,431.33", "0", "akshare · Unadjusted"]);
    await panel.locator("h3").evaluate(node => node.scrollIntoView({ block: "start" }));
    await screenshot("session-en-observations");
    await chart.getByRole("button", exact("Open in Canvas")).press("Enter");
    await canvas.getByRole("img", exact("Daily candlestick chart")).waitFor();
    await input.fill("未发送草稿 · Draft remains");
    await stream.evaluate(node => { node.scrollTop = 120; });
    await page.getByRole("button", exact("Jump to latest")).waitFor();
    const before = await stream.evaluate(node => node.scrollTop);
    assert.ok(before > 0);
    const name = await page.locator("#sessionTitle").innerText();
    await canvas.getByRole("button", exact("Expand Canvas")).press("Enter");
    await page.locator("#app.overview-expanded").waitFor();
    await canvas.getByRole("img", exact("Daily candlestick chart")).waitFor();
    await page.getByRole("button", exact("Interface settings")).click();
    await page.getByLabel("Language", { exact: true }).selectOption("zh-CN");
    await page.getByLabel("语言", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    const chineseCanvas = page.getByRole("complementary", exact("研究画布"));
    await chineseCanvas.getByRole("img", exact("日 K 线")).waitFor();
    await page.locator("#app.overview-expanded").waitFor();
    await screenshot("canvas-expanded-selection-zh");
    await chineseCanvas.getByRole("button", exact("返回对话")).press("Enter");
    await page.locator("#app.overview-expanded").waitFor({ state: "detached" });
    await chineseCanvas.getByRole("img", exact("日 K 线")).waitFor();
    await page.getByRole("button", exact("复制回答")).waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
    assert.equal(await page.locator("#sessionTitle").innerText(), name);
    assert.equal(await input.inputValue(), "未发送草稿 · Draft remains");
    assert.equal((await turn.locator(".answer .markdown-body").allInnerTexts()).join(""), content);
    assert.equal(await page.locator(".turn-user").last().locator(".question p").innerText(), question);
    assert.ok(Math.abs(await stream.evaluate(node => node.scrollTop) - before) <= 6, "Expanding Canvas, switching language and returning changed the Session reading position");
    await screenshot("canvas-return-selection-zh");
    await chineseCanvas.getByRole("button", exact("返回行情概览")).press("Enter");
    assert.equal(await chart.getByRole("button", exact("K 线")).getAttribute("aria-pressed"), "true");
    await workspaceDetails(chart, { expand: "展开行情", collapse: "收起行情", title: "行情详情 · 600519.SH", plot: "日 K 线", table: "表格" }, "session-workspace-table-zh");
    assert.match(await row.innerText(), /未复权/);
    assert.equal(await panel.locator("details").getAttribute("open"), "");
    await panel.getByText("按标的、交易日、来源和价格口径对齐。同一条观察以最近返回的数据更新。", { exact: true }).waitFor();
    await panel.locator("h3").evaluate(node => node.scrollIntoView({ block: "start" }));
    await screenshot("session-zh-observations");
    await historyToggle.click();
    assert.equal(await record.locator(".tool-outcome, .tool-excerpt").count(), 0);
    await record.getByText("调用详情", { exact: true }).waitFor();
    await historyToggle.click();
    await page.reload();
    await page.getByRole("button", exact("复制回答")).waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
    assert.equal(await input.inputValue(), "未发送草稿 · Draft remains");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", exact("界面设置")).click();
    await page.getByLabel("语言", { exact: true }).selectOption("en");
    await page.keyboard.press("Escape");
    await workspaceDetails(chart, englishDetails, "session-workspace-table-narrow", { pointer: true });
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    await chart.getByRole("button", exact("Open in Canvas")).press("Enter");
    await canvas.getByRole("img", exact("Daily close trend")).waitFor();
    await screenshot("session-canvas-narrow");
    const chartCheck = canvas.getByRole("button", { name: /Check this chart/ });
    await chartCheck.press("Enter");
    const evidence = page.getByRole("tabpanel", exact("Evidence"));
    const linked = evidence.locator(".chart-evidence");
    await linked.waitFor();
    assert.match(await linked.innerText(), /2026-06-16.*1,407.19/);
    assert.match(await linked.innerText(), /canvas-preview-1\b/);
    const detail = evidence.locator("details.tool-result").first();
    await detail.locator("summary").click();
    await detail.locator("pre").scrollIntoViewIfNeeded();
    const readPosition = await evidence.evaluate(el => el.scrollTop);
    assert.ok(readPosition > 0);
    await page.locator("#research-tab-report").click();
    await page.locator("#research-tab-report").press("ArrowLeft");
    await detail.locator("pre").waitFor();
    assert.ok(Math.abs(await evidence.evaluate(el => el.scrollTop) - readPosition) <= 2);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.matches(".chart-check button"));
    assert.equal(await input.inputValue(), "未发送草稿 · Draft remains");
    await canvas.getByRole("button", exact("Back to Market Overview")).click();
    await page.getByRole("button", exact("Back to conversation")).click();
    const marketCanvas = page.getByRole("complementary", exact("Market Overview"));
    await marketCanvas.waitFor({ state: "hidden" });
    await page.getByRole("button", exact("Market Overview")).click();
    const narrowOverlay = await marketCanvas.boundingBox();
    await marketCanvas.getByRole("button", exact("Expand overview")).press("Enter");
    const workspace = await page.locator("#app > .workspace").boundingBox();
    assert.deepEqual(await marketCanvas.boundingBox(), workspace);
    assert.ok(workspace.height > narrowOverlay.height);
    const topbar = await page.locator("#app > header").boundingBox();
    const statusBar = await page.locator("#app > footer").boundingBox();
    assert.ok(workspace.y >= topbar.y + topbar.height);
    assert.equal(workspace.y + workspace.height, statusBar.y);
    assert.ok(844 - statusBar.y - statusBar.height <= 8);
    await screenshot("market-canvas-expanded-narrow");
    await marketCanvas.getByRole("button", exact("Back to conversation")).press("Enter");
    await marketCanvas.waitFor({ state: "hidden" });
    assert.equal(await input.inputValue(), "未发送草稿 · Draft remains");
    await panel.locator("h3").evaluate(node => node.scrollIntoView({ block: "start" }));
    await screenshot("session-en-narrow");
    await historyToggle.click();
    await details.waitFor();
    assert.equal(await record.locator(".tool-outcome, .tool-excerpt").count(), 0);
    assert.equal(await stream.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await historyToggle.click();
    const leak = await stream.evaluate(node => {
      const labels = [...node.querySelectorAll(".turn-meta, .tool-record-title, .tool-record-state, .research-market-card [aria-label], .research-market-card summary, .research-market-card th")]
        .map(element => [element.textContent, element.title, element.getAttribute("aria-label")].filter(Boolean).join(" "));
      return labels.filter(label => /\p{Script=Han}/u.test(label));
    });
    assert.deepEqual(leak, []);
    assert.equal(await stream.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", exact("New session")).click();
    await empty.waitFor();
    await input.fill("Compare date ranges");
    await page.getByRole("button", exact("Send question")).click();
    await page.locator(".run-badge[data-state=settled]").waitFor();
    for (const [days, start] of [[20, "2026-09-07"], [60, "2026-07-13"], [90, "2026-06-01"]]) {
      const range = chart.getByRole("button", exact(days === 90 ? "All" : `${days} days`));
      await range.click();
      assert.equal(await range.getAttribute("aria-pressed"), "true");
      const dateRange = await chart.locator(".research-market-range").innerText();
      const [firstDate, lastDate] = dateRange.match(/\d{4}-\d{2}-\d{2}/g);
      assert.deepEqual([firstDate, lastDate], [start, "2026-10-02"]);
      await chart.getByRole("button", exact(englishDetails.expand)).click();
      const detail = page.getByRole("region", exact(englishDetails.title));
      await detail.getByRole("img", exact(englishDetails.plot)).waitFor();
      assert.match(await detail.locator(".research-table-meta").innerText(), new RegExp(`\\b${days} trading days\\b`));
      await detail.getByRole("button", exact(englishDetails.table)).click();
      const dates = await detail.locator("tbody time").allTextContents();
      assert.equal(dates.length, days);
      assert.equal(dates[0], firstDate);
      assert.equal(dates.at(-1), lastDate);
      assert.deepEqual((await detail.locator("tbody tr").last().locator("td").allTextContents()).slice(-2), ["1,470.55", "65,900"]);
      await screenshot(`session-workspace-table-${days}-days`);
      await detail.getByRole("button", exact(englishDetails.collapse)).click();
    }
    assert.deepEqual(errors, []);
    await captureGallery(browser, output);
    return { defaultLanguage: "en", switched: ["zh-CN", "en"], sessionAndDraftPreserved: true, readingPositionPreserved: true, chartModePreserved: true, savedLanguagePersisted: true, workspaceOnly: true, singleClickExpand: true, expandedDateRanges: [20, 60, 90], externalControlsUsable: true, goldAccent: true, glyphFocus: true, quoteDetailsOnDemand: true, englishLabelLeak: false };
  } finally {
    await context.close();
  }
}
