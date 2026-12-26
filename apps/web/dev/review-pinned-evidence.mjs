import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

// The Host owns two immutable versions plus a newer unreported turn. No mock table or preview response.
export async function capturePinnedReport(browser, fixture, directory) {
  const viewport = { width: 1440, height: 900 };
  const context = await browser.newContext({ viewport, acceptDownloads: true, recordVideo: { dir: directory, size: viewport } });
  const page = await context.newPage();
  const button = name => page.getByRole('button', { name, exact: true });
  const shot = name => page.screenshot({ path: join(directory, name + '.png'), scale: 'css' });
  const trace = [], downloads = [];
  const state = async () => (await page.request.get(fixture.control + '/state')).json();
  try {
    await page.goto(fixture.origin);
    await page.getByTitle('Show sessions', { exact: true }).click();
    await page.locator('.session-select').filter({ hasText: '报告体验 · 合成研究' }).click();
    await page.locator('#sessionTitle').filter({ hasText: '报告体验' }).waitFor();
    await page.getByTitle('Hide sessions', { exact: true }).first().click();
    await button('Hide overview').click();
    await page.locator('#stream .session-observations').last().getByText('99', { exact: true }).waitFor();
    const draft = page.locator('#input'), stream = page.locator('#stream');
    await draft.fill('Return to my unsent draft');
    const scroll = await stream.evaluate(el => { el.scrollTop = 80; return el.scrollTop; });
    assert.ok(scroll > 0);
    const before = await state();
    page.on('request', request => {
      if (request.url().endsWith('/api/workbench/rpc')) trace.push(request.postDataJSON().method);
    });
    page.on('download', download => downloads.push(download.suggestedFilename()));
    const versions = async () => {
      await button('Research results').click();
      await page.getByRole('tab', { name: 'Report versions' }).click();
    };
    const reader = page.locator('.report-view'), panel = reader.locator('.report-observations');
    const report = version => page.locator('.evidence-card').filter({ hasText: 'Daily study v' + version });
    const open = async version => {
      await report(version).locator('.report-actions .primary-action').click();
      await reader.getByRole('status').filter({ hasText: 'Sandboxed preview' }).waitFor();
      assert.equal(await reader.locator('h2').textContent(), 'Daily study v' + version);
      await panel.locator('summary').first().click();
      const rows = await panel.locator('tbody tr').evaluateAll(list => list.map(row => [...row.cells].map(cell => cell.innerText)));
      assert.deepEqual(rows[0], ['2026-10-01', '600000.SH', '11.25', 'Not provided', 'Synthetic daily · Unadjusted']);
      if (version === 2) assert.deepEqual(rows[1], ['2026-10-02', '600000.SH', '18.5', '0', 'Synthetic daily · Unadjusted']);
      assert.equal(rows.length, version);
      await panel.getByText('Volume · source units', { exact: true }).waitFor();
    };
    await versions();
    await report(1).scrollIntoViewIfNeeded();
    await shot('daily-01-versions');
    await open(1);
    await shot('daily-02-pinned-wide');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('daily-03-pinned-narrow');
    const table = panel.locator('.session-observation-rows');
    assert.ok(await table.evaluate(el => { el.scrollLeft = el.scrollWidth; return el.scrollLeft > 0 && document.documentElement.scrollWidth <= innerWidth; }));
    await shot('daily-04-source-narrow');
    await page.setViewportSize(viewport);
    await button('Back to workbench').press('Enter');
    await page.locator('#sessionTitle:focus').waitFor();
    assert.equal(await draft.inputValue(), 'Return to my unsent draft');
    assert.equal(await stream.evaluate(el => el.scrollTop), scroll);
    await shot('daily-05-return');
    await versions(); await open(2);
    await shot('daily-06-zero');
    await button('Back to versions').click(); await open(1);
    assert.deepEqual(downloads, []);
    const original = page.waitForEvent('download');
    await button('Download original HTML').click();
    assert.match(await readFile(await (await original).path(), 'utf8'), /Synthetic daily · 2026-10-01 · 11.25/);
    await button('Back to versions').click();
    const summary = page.waitForEvent('download');
    await button('Download current summary (Markdown)').click();
    assert.equal((await summary).suggestedFilename(), 'research-summary.md');
    await page.locator('.evidence-card').filter({ hasText: '固定报告交互体验' }).locator('.primary-action').click();
    await reader.getByText('No verified daily observations for this version.').waitFor();
    await reader.getByRole('status').filter({ hasText: 'Sandboxed preview' }).waitFor();
    assert.equal(await panel.count(), 0);
    await shot('daily-07-legacy');
    await button('Back to versions').click(); await open(1);
    await button('Review records').click();
    await button('Set thesis baseline').click();
    const source = page.locator('.thesis-form select[name=source]');
    const saved = before.snapshot.output.artifacts.find(item => item.id === 'daily-report' && item.version === 1);
    assert.equal(await source.inputValue(), saved.id + '@' + saved.sha256);
    assert.equal(await source.locator('option').count(), 1);
    await shot('daily-08-pinned-source');
    const after = await state();
    assert.equal(after.modelRequests + after.priceCalls + after.pdfCalls, 0);
    assert.equal(after.snapshot.revision, before.snapshot.revision);
    assert.equal(trace.filter(method => method === 'reload').length, 4);
    assert.ok(trace.every(method => ['session', 'reload'].includes(method)), trace.join(', '));
    const readTrace = [...trace];
    const fill = async fields => {
      for (const [name, value] of Object.entries(fields)) await page.locator('.thesis-form [name="' + name + '"]').fill(value);
    };
    await fill({ group: 'synthetic', symbol: '600000.SH', statement: 'Daily close above 10', metric: 'close', period: 'day', unit: 'CNY',
      definition: 'unadjusted daily close', before: '11.25', threshold: '10' });
    const tab = name => page.getByRole('tab', { name, exact: true }).click();
    await tab('Evidence');
    await tab('Report versions');
    await report(2).getByRole('button', { name: 'View records' }).click();
    await button('Back to versions').waitFor();
    await tab('Review records');
    const field = name => page.locator('.thesis-form [name="' + name + '"]');
    assert.equal(await field('statement').inputValue(), 'Daily close above 10');
    assert.equal(await source.inputValue(), saved.id + '@' + saved.sha256);
    assert.equal(await page.locator('#research-content').count(), 1);
    await shot('daily-baseline-draft');
    // Persist on the fixture Host, then drop only its first reply.
    const baselineIds = [];
    const loseReply = async route => {
      const { method, args } = route.request().postDataJSON();
      if (method !== 'establishThesis') return route.continue();
      baselineIds.push(args[0].requestId);
      if (baselineIds.length > 1) return route.continue();
      const response = await route.fetch();
      assert.equal(response.ok(), true);
      return route.abort();
    };
    await page.route('**/api/workbench/rpc', loseReply);
    try {
      await button('Set and save baseline').click();
      await page.locator('.thesis-content .connection-error').waitFor();
      await button('Set thesis baseline').click();
      await button('Set and save baseline').click();
      await button('Back to pinned record').waitFor();
      assert.equal(baselineIds.length, 2);
      assert.ok(baselineIds[0] && baselineIds[0] === baselineIds[1]);
    } finally { await page.unroute('**/api/workbench/rpc', loseReply); }
    await button('Back to pinned record').click();
    await button('Review this thesis').click();
    await fill({ summary: 'Synthetic event to verify', eventUrl: 'https://example.com/daily-event' });
    await tab('Evidence');
    await tab('Review records');
    assert.equal(await field('summary').inputValue(), 'Synthetic event to verify');
    assert.equal(await field('eventUrl').inputValue(), 'https://example.com/daily-event');
    await shot('daily-event-draft');
    await button('Save pinned review').click();
    await button('Back to pinned record').click();
    await button('View original baseline').waitFor();
    await shot('daily-09-linked-records');
    await button('View reference report').click();
    await reader.getByRole('status').filter({ hasText: 'Sandboxed preview' }).waitFor();
    assert.equal(await reader.locator('h2').textContent(), 'Daily study v1');
    await button('Review records').click();
    await button('View original baseline').click();
    await reader.getByRole('status').filter({ hasText: 'Sandboxed preview' }).waitFor();
    const baseline = reader.frameLocator('.report-frame').frameLocator('#report');
    assert.ok((await baseline.locator('body').innerText()).includes(saved.sha256));
    await button('Back to workbench').click();
    await versions(); await open(2); await button('Review records').click();
    await page.getByText('No reviews for this version yet.', { exact: false }).waitFor();
    assert.equal(await page.locator('.thesis-record').count(), 0);
    const verifySecond = async () => {
      await page.getByRole('tab', { name: 'Review records' }).click();
      await button('Set thesis baseline').click();
      const second = before.snapshot.output.artifacts.find(item => item.id === 'daily-report' && item.version === 2);
      assert.equal(await source.inputValue(), second.id + '@' + second.sha256);
      assert.equal(await source.locator('option').count(), 1);
    };
    await page.getByRole('tab', { name: 'Evidence', exact: true }).click();
    await verifySecond();
    await button('Show all records').click();
    await page.getByRole('tab', { name: 'Report versions' }).click();
    await report(2).getByRole('button', { name: 'View records' }).click();
    await button('Back to versions').waitFor();
    await verifySecond();
    await shot('daily-10-second-source');
    await button('Pinned record').click();
    await tab('Report versions');
    await button('Back to versions').click();
    const delayed = Promise.withResolvers();
    const holdRead = async route => {
      if (route.request().postDataJSON().method === 'reload') await delayed.promise;
      await route.continue();
    };
    await page.route('**/api/workbench/rpc', holdRead);
    try {
      const pendingRead = page.waitForRequest(r => r.url().endsWith('/api/workbench/rpc') && r.postDataJSON().method === 'reload');
      await report(1).getByRole('button', { name: 'View records' }).click();
      await pendingRead;
      await verifySecond();
      await field('statement').fill('Only v2 contains the second day');
      delayed.resolve();
      await tab('Report versions');
      await button('Back to versions').waitFor();
      await verifySecond();
      assert.equal(await field('statement').inputValue(), 'Only v2 contains the second day');
    } finally { delayed.resolve(); await page.unroute('**/api/workbench/rpc', holdRead); }
    assert.equal((await state()).modelRequests, 0);
    return { synthetic: true, source: saved, close: 11.25, laterClose: 18.5, unpublishedClose: 99, downloads,
      trace: readTrace, scroll, draftPreserved: true, reviewScopedToFirstVersion: true, secondSourceRestored: true, retryIdReused: true, formDraftsPreserved: true, lateReadKeptSource: true };
  } finally { await context.close(); }
}
