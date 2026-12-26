async (page, output = 'output/playwright/report-ui') => {
  if (!await page.locator('.report-view').count()) {
    await page.getByRole('combobox', { name: '研究问题', exact: true }).fill('保留这条未发送草稿');
    await page.getByRole('button', { name: '研究成果', exact: true }).click();
    await page.getByRole('tab', { name: '报告版本', exact: true }).click();
    await page.getByRole('button', { name: '打开交互报告', exact: true }).first().click();
  }
  await page.getByRole('status').filter({ hasText: '隔离交互预览' }).waitFor();
  const report = page.frameLocator('iframe[title="隔离交互报告"]').frameLocator('iframe[title="报告正文"]');
  if (!await page.locator('.report-view h2').evaluate(el => el === document.activeElement)) throw new Error('Report heading lost focus');
  const boxes = report.locator('.ec-box'), prices = boxes.first();
  const inspect = async (box, key, expected) => {
    const canvas = box.locator('canvas');
    if (key) await canvas.press(key);
    else await canvas.hover({ position: { x: 1, y: 50 } });
    const text = (await box.locator('output').innerText()).replaceAll(',', '');
    if (expected.some(value => !text.includes(value))) throw new Error('Incorrect chart values for ' + key + ': ' + text);
  };
  const theme = await report.locator('html').getAttribute('data-theme');
  await report.getByRole('button', { name: 'Toggle theme', exact: true }).click();
  if (await report.locator('html').getAttribute('data-theme') === theme) throw new Error('Theme did not change');
  const expected = [['2026-08-01', '20.5', '100000'], ['质量', '75'], ['质量', '75'], ['质量', '75', '25'], ['2026-08-01', '1.23', '1.14', '1.08']];
  for (const [i, values] of expected.entries()) {
    const box = boxes.nth(i);
    await box.scrollIntoViewIfNeeded();
    if (!await box.locator('canvas').evaluate(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      return new Uint32Array(pixels.buffer).some((color, _, all) => color !== all[0]);
    })) throw new Error('Empty plot ' + i);
    await inspect(box, 'Home', values);
    await box.getByRole('button', { name: 'Raw', exact: true }).click();
    const raw = await box.locator('.ec-raw pre').innerText();
    if (values.some(value => !raw.includes(value))) throw new Error('Missing raw values for plot ' + i);
    await box.getByRole('button', { name: 'Chart', exact: true }).click();
  }
  await inspect(boxes.last(), 'ArrowRight', ['2026-08-02', '1.31', '—']);
  await inspect(prices, 'End', ['2026-10-09', '27.4', '148300', 'MA60', 'MACD']);
  await inspect(prices, null, ['2026-08-01', '开 20 高 21 低 19 收 20.5', 'Vol 100000']);
  const zoom = prices.locator('input[type=range]').first();
  await zoom.press('ArrowRight');
  await inspect(prices, 'Home', ['2026-08-02', '事件', '20.6', '100700']);
  await zoom.press('Home');
  await prices.getByRole('button', { name: '周K' }).click();
  await inspect(prices, 'Home', ['2026-08-07', '21.1']);
  await prices.getByRole('button', { name: '日K' }).click();
  await report.getByRole('button', { name: 'Trajectory', exact: true }).click();
  await report.getByRole('heading', { name: '合成轨迹', exact: true }).waitFor();
  await report.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await inspect(prices, 'Home', expected[0]);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载原始 HTML', exact: true }).click();
  const download = await downloading;
  await download.saveAs('output/playwright/report-ui/original.html');
  await page.getByRole('button', { name: '返回研究工作区', exact: true }).click();
  await page.locator('#sessionTitle:focus').waitFor({ timeout: 2_000 });
  const draft = await page.getByRole('combobox', { name: '研究问题', exact: true }).inputValue();
  if (draft !== '保留这条未发送草稿') throw new Error('Draft changed on return: ' + draft);
  await page.getByRole('button', { name: '研究成果', exact: true }).click();
  await page.getByRole('tab', { name: '报告版本', exact: true }).click();
  const originalRow = page.locator('.evidence-card').filter({ hasText: '固定报告交互体验' });
  if (await page.locator('.evidence-card .badge').filter({ hasText: '最新记录' }).count()) throw Error('Unrelated reports have no global latest version');
  await originalRow.getByRole('button', { name: '打开交互报告', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '隔离交互预览' }).waitFor();
  await page.getByRole('button', { name: '返回版本列表', exact: true }).press('Enter');
  await originalRow.locator('button:focus').filter({ hasText: '打开交互报告' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('status').filter({ hasText: '隔离交互预览' }).waitFor();
  let captures = 0;
  for (const [width,height,name] of [[1440,900,'04-wide-chart'],[1024,768,'05-medium'],[390,844,'06-narrow-chart']]) {
    await page.setViewportSize({ width, height });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('App overflow: ' + name);
    const names = width === 1024 ? [name] : [name, 'bars-'+width, 'radar-'+width, 'comparison-'+width, 'nav-'+width];
    for (const [i, file] of names.entries()) {
      const box = boxes.nth(i);
      if (i === 0) await inspect(prices, 'End', ['2026-10-09', '27.4', '148300']);
      else await inspect(box, 'Home', expected[i]);
      // The saved report has a sticky header and smooth scrolling.
      await box.locator('canvas').evaluate(el => window.scrollBy({ top: el.getBoundingClientRect().top - 89, behavior: 'instant' }));
      await page.screenshot({ path: output + '/' + file + '.png', scale: 'css' });
      captures++;
    }
  }
  return { themeChanged: true, rawValues: true, charts: ['candles', 'bars', 'radar', 'comparison', 'NAV'], zoom: true, trajectory: 'visible', draftPreserved: true, originalDownload: download.suggestedFilename(), captures };
}
