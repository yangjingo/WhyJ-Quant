async page => {
  const params = new URL(page.url()).searchParams;
  const control = params.get("control");
  const baseline = params.has("baseline");
  const output = "output/web-react/session-transcript-" + (params.has("desktop") ? "desktop-" : "");
  if (!control) throw new Error("Use the control origin from the isolated review-host fixture");
  const exact = name => ({ name, exact: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const scroll = page.getByRole("region", exact("研究会话"));
  const assistant = scroll.locator(".turn-assistant").last();
  const input = page.getByRole("combobox", exact("研究问题"));
  const overview = page.getByRole("button", exact("行情概览"));
  const atLatest = () => page.waitForFunction(() => {
    const el = document.querySelector("#stream");
    return el && el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
  });
  const bottomGap = () => scroll.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
  const measure = () => assistant.evaluate(article => {
    const stream = article.closest("#stream");
    const main = stream.closest("main");
    const mainStyle = getComputedStyle(main);
    const width = article.getBoundingClientRect().width;
    const style = getComputedStyle(article);
    const inset = parseFloat(style.paddingLeft);
    return { viewport: innerWidth, article: width, stream: stream.clientWidth, main: main.getBoundingClientRect().width,
      mainContent: main.clientWidth, inset, content: article.querySelector(".answer").getBoundingClientRect().width, borders: parseFloat(mainStyle.borderLeftWidth) + parseFloat(mainStyle.borderRightWidth),
      horizontalOverflow: stream.scrollWidth - stream.clientWidth };
  });
  const advance = async (phase, heading) => {
    let ready = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      const state = await (await page.request.get(control + "/state")).json();
      if (state.canAdvance) {
        if (state.stage !== "session-" + phase) throw new Error("Unexpected transcript phase " + state.stage);
        ready = true;
        break;
      }
      await page.waitForTimeout(75);
    }
    if (!ready) throw new Error("Fixture cannot advance");
    const response = await page.request.post(control + "/advance");
    if (!response.ok()) throw new Error("Fixture phase could not advance");
    await assistant.getByRole("heading", exact(heading)).waitFor();
  };
  let question = 0;
  const start = async () => {
    await input.fill("SESSION-FOLLOW " + ++question);
    await page.getByRole("button", exact("发送问题")).click();
    await assistant.getByRole("heading", exact("流式研究 · 合成样本")).waitFor();
    await atLatest();
  };
  const stop = page.getByRole("button", exact("停止生成"));
  if (await stop.isVisible()) await stop.click();
  if (await assistant.count()) {
    await page.getByRole("button", exact("新建会话")).click();
    await page.getByRole("heading", exact("开始一份研究")).waitFor();
  }
  if (!await page.locator("#overview").isVisible()) await overview.click();
  await start();
  const wide = await measure();
  await page.screenshot({ path: output + (baseline ? "before" : "wide-follow") + ".png" });
  await assistant.locator(".answer").evaluate(answer => answer.style.paddingBottom = "175px");
  await page.waitForTimeout(180);
  const afterReflow = await bottomGap();
  await assistant.locator(".answer").evaluate(answer => answer.style.removeProperty("padding-bottom"));
  if (baseline) {
    if (wide.stream - wide.article < 100 || afterReflow < 120) throw new Error("Baseline failure did not reproduce");
    return { wide, afterReflow, originalFailureReproduced: true };
  }
  if (Math.abs(wide.article - wide.stream) > 1 || wide.horizontalOverflow > 1 || afterReflow > 2) throw new Error("Width or late resize failed: " + JSON.stringify({wide,afterReflow}));
  if (wide.inset !== 40 || Math.abs(wide.content - (wide.article - 2 * wide.inset)) > 1) throw new Error("Wide content gutter is incorrect");
  if (await assistant.locator(".agent-status").evaluate(el => getComputedStyle(el).position) !== "static") throw new Error("Running status overlays the reply");
  await overview.click();
  await atLatest();
  const full = await measure();
  if (full.article <= wide.article || Math.abs(full.article - full.stream) > 1 || full.horizontalOverflow > 1) throw new Error("Full-width Session did not fill its pane");
  await page.screenshot({path:output + "full-width.png"});
  await overview.click();
  await atLatest();
  const earlierLine = assistant.getByText(/^观察 18 /);
  const earlierBottom = (await earlierLine.boundingBox()).y;
  await advance(1, "收盘价轨迹");
  await atLatest();
  if ((await earlierLine.boundingBox()).y >= earlierBottom) throw new Error("New content did not move earlier content upwards");
  await scroll.focus();
  await page.keyboard.press("Home");
  await page.waitForFunction(() => (document.querySelector("#stream")?.scrollTop ?? 0) <= 2);
  const jump = page.getByRole("button", exact("回到底部"));
  await jump.waitFor();
  const jumpStyle = await jump.evaluate(button => {
    const icon = button.querySelector("svg");
    const style = getComputedStyle(icon);
    const hit = button.getBoundingClientRect();
    return [icon.querySelector("use")?.getAttribute("href")?.split("#").at(-1), style.width, style.height, style.strokeWidth, hit.width, hit.height, button.title];
  });
  if (jumpStyle.join() !== ["arrow-down", "14px", "14px", "1px", 44, 44, "回到底部"].join()) throw new Error("Return to bottom does not use the shared icon control");
  const bookmarked = await scroll.evaluate(el => el.scrollTop);
  await advance(2, "成交量与缺失值");
  if (Math.abs((await scroll.evaluate(el => el.scrollTop)) - bookmarked) > 2 || !await jump.isVisible()) throw new Error("Incoming text moved the reader from " + bookmarked + " to " + await scroll.evaluate(el => el.scrollTop));
  await page.screenshot({path:output + "reading-history.png"});
  await jump.focus();
  await page.keyboard.press("Enter");
  await atLatest();
  if (!await scroll.evaluate(el => document.activeElement === el) || await jump.count()) throw new Error("Return to latest lost keyboard focus");
  await page.setViewportSize({ width:390,height:844 });
  await advance(3, "样本比较");
  await atLatest();
  const narrow = await measure();
  const tableLocallyScrollable = await assistant.locator(".table-scroll").evaluate(el => el.scrollWidth > el.clientWidth);
  if (Math.abs(narrow.article - narrow.stream) > 1 || narrow.horizontalOverflow > 1 || !tableLocallyScrollable || narrow.inset !== 16 || Math.abs(narrow.content - (narrow.article - 2 * narrow.inset)) > 1) throw new Error("Narrow width or table failed");
  await page.screenshot({path:output + "narrow.png"});
  const cells = await assistant.getByRole("table").locator("tbody td").allTextContents();
  if (cells.join("|") !== "示例标的|2026-10-23|12.00|100|合成|未复权") throw new Error("Streamed sample values or source changed");
  await advance(4, "研究结束");
  await assistant.getByText("最后一行 · 合成数据仅供会话体验。",{exact:true}).waitFor();
  await atLatest();
  await page.setViewportSize({width:1440,height:900});
  await page.waitForTimeout(120);
  await scroll.evaluate(el => { el.scrollTop = 170; });
  await jump.waitFor();
  const saved = await scroll.evaluate(el => el.scrollTop);
  const name = await page.locator("#sessionTitle").innerText();
  await page.getByRole("button",exact("新建会话")).click();
  await page.getByRole("heading",exact("开始一份研究")).waitFor();
  const compact = await page.addStyleTag({ content: "#stream .answer { max-height: 50px; overflow: hidden; }" });
  await page.getByRole("button",{name:/展开会话侧栏/}).click();
  await page.locator("#projects").getByRole("button",{name:new RegExp(name.replace(/^◉/,"").trim().replace(/[.*+?^$(){}|[\]\\]/g,"\\$&"))}).first().click();
  await assistant.getByRole("heading",exact("研究结束")).waitFor({ state: "attached" });
  const whileCompact = await scroll.evaluate(el => el.scrollHeight - el.clientHeight);
  if (whileCompact >= saved) throw new Error("The short initial layout did not clamp the saved position");
  await compact.evaluate(element => element.remove());
  await jump.waitFor();
  await page.waitForFunction(expected => Math.abs(document.querySelector("#stream").scrollTop - expected) <= 2, saved);
  await page.emulateMedia({reducedMotion:"reduce"});
  await start();
  if (await assistant.evaluate(el => getComputedStyle(el).animationName) !== "none") throw new Error("Reduced motion is ignored");
  if (await jump.count()) throw new Error("A new question did not resume the bottom follow");
  await page.emulateMedia({reducedMotion:"no-preference"});
  await stop.click();
  await page.waitForFunction(() => document.querySelector(".run-badge")?.getAttribute("data-state") === "cancelled");
  if (errors.length) throw new Error(errors.join("\n"));
  return { wide, full, narrow, reducedMotion: true, initialGapAfterReflow:afterReflow, historyScrollRestored:saved, keyboardResume:true, tableLocallyScrollable };
}
