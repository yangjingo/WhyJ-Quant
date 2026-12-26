async ({ page, control, output }) => {
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const setMode = async value => { const response = await fetch(control + '/mode?value=' + value); if (!response.ok) throw new Error('Fixture mode failed'); };
  const pageErrors = []; page.on('pageerror', error => pageErrors.push(String(error)));
  await page.setViewportSize({ width: 1440, height: 900 });
  const rejectDraft = (status, code) => async route => {
    const payload = route.request().postDataJSON();
    if (payload.method === 'startDataDraft') return route.fulfill({ status, json: { ok: false, error: { code, message: 'synthetic failure' } } });
    return route.continue();
  };
  const legacy = rejectDraft(404, 'METHOD_NOT_FOUND');
  await page.route('**/api/workbench/rpc', legacy);
  await page.getByRole('button', { name: /研究源/ }).click();
  await page.getByText('研究工具使用下面的数据源。', { exact: false }).waitFor();
  assert(await page.getByLabel('研究数据源').count() === 1 && await page.getByLabel('数据市场').count() === 0, 'old Host must retain legacy selector');
  await page.screenshot({ path: output + '/source-old-host.png' });
  const waitSource = async expected => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if ((await (await fetch(control + '/state')).json()).source === expected && await page.getByLabel('研究数据源').isEnabled()) return;
      await page.waitForTimeout(100);
    }
    throw new Error('Legacy source update did not complete: ' + expected);
  };
  await page.getByLabel('研究数据源').selectOption('tickflow'); await waitSource('tickflow');
  await page.getByLabel('研究数据源').selectOption('llmquant-data'); await waitSource('llmquant-data');
  await page.getByRole('button', { name: '关闭窗口' }).click(); await page.unroute('**/api/workbench/rpc', legacy);
  const unavailable = rejectDraft(503, 'HOST_STOPPING');
  await page.route('**/api/workbench/rpc', unavailable);
  await page.getByRole('button', { name: /研究源/ }).click();
  await page.getByRole('alert').filter({ hasText: '无法打开数据源草稿' }).waitFor();
  assert(await page.getByText('研究工具使用下面的数据源。', { exact: false }).count() === 0, 'connection failure must not silently fall back');
  await page.getByRole('button', { name: '关闭窗口' }).click(); await page.unroute('**/api/workbench/rpc', unavailable);
  await page.getByRole('button', { name: /研究源/ }).click(); await page.getByLabel('数据市场').waitFor();
  await page.getByLabel('数据市场').focus(); await page.keyboard.press('Tab');
  assert(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')) === '研究数据源', 'keyboard order');
  await page.getByLabel('数据市场').selectOption('A'); await page.getByLabel('研究数据源').selectOption('tickflow');
  assert(await page.getByRole('link', { name: '官方申请地址 ↗' }).getAttribute('href') === 'https://tickflow.org/auth/register/', 'official link');
  assert(await page.getByLabel('数据源 API 密钥').getAttribute('type') === 'password', 'key must be masked');
  assert(await page.getByRole('button', { name: '保存已验证配置' }).isDisabled(), 'unverified save must be disabled');
  await page.getByRole('button', { name: '检查连接' }).click(); await page.getByText('缺少凭据', { exact: true }).waitFor();
  await page.getByLabel('数据源 API 密钥').fill('synthetic-ui-key');
  await page.screenshot({ path: output + '/source-wide.png' });
  await setMode('auth-failed'); await page.getByRole('button', { name: '检查连接' }).click();
  await page.getByText('凭据未通过认证').waitFor(); assert(await page.getByRole('button', { name: '保存已验证配置' }).isDisabled(), 'authentication failure cannot save');
  await setMode('empty'); await page.getByRole('button', { name: '检查连接' }).click(); await page.getByText('样本为空').waitFor();
  for (const [mode, label] of [['permission-denied', '当前账号没有接口权限'], ['timeout', '检查超时'], ['unavailable', '数据源暂不可用'], ['invalid-input', '样本代码或日期无效']]) {
    await setMode(mode); await page.getByRole('button', { name: '检查连接' }).click(); await page.getByText(label, { exact: true }).waitFor();
    assert(await page.getByRole('button', { name: '保存已验证配置' }).isDisabled(), mode + ' must not save');
  }
  await setMode('slow'); await page.getByRole('button', { name: '检查连接' }).click();
  await page.getByRole('button', { name: '取消检查' }).waitFor(); await page.getByRole('button', { name: '取消检查' }).click();
  await page.getByText('已取消检查，草稿保留；密钥不再回显，保存前请重新检查。').waitFor();
  await page.waitForTimeout(4300); assert(await page.getByRole('button', { name: '保存已验证配置' }).isDisabled(), 'late result cannot enable save');
  await setMode('ready'); await page.getByRole('button', { name: '检查连接' }).click(); await page.getByText('样本检查通过').waitFor();
  assert(await page.getByRole('button', { name: '保存已验证配置' }).isEnabled(), 'verified draft should save');
  assert(await page.getByLabel('数据源 API 密钥').inputValue() === '', 'staged key should clear');
  await page.getByLabel('数据源 API 密钥').fill('synthetic-replacement-key');
  assert(await page.getByRole('button', { name: '保存已验证配置' }).isDisabled(), 'changed key must invalidate');
  await page.getByRole('button', { name: '检查连接' }).click(); await page.getByText('样本检查通过').waitFor();
  assert(!(await page.locator('body').innerText()).includes('synthetic-ui-key'), 'secret appeared in page text');
  assert(!JSON.stringify(await page.evaluate(() => ({ ...localStorage }))).includes('synthetic-ui-key'), 'secret entered local storage');
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: output + '/source-narrow.png' });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'narrow layout overflow');
  assert(await page.locator('.settings-main').evaluate(element => element.scrollWidth <= element.clientWidth), 'settings panel overflow');
  await page.getByLabel('样本标的').fill('600000.SH');
  assert(await page.getByRole('button', { name: '保存已验证配置' }).isDisabled(), 'changed sample must invalidate');
  await page.getByRole('button', { name: '检查连接' }).click(); await page.getByText('样本检查通过').waitFor();
  await fetch(control + '/conflict'); await page.getByRole('button', { name: '保存已验证配置' }).click();
  await page.getByRole('alert').filter({ hasText: '设置已被其他窗口修改' }).waitFor();
  assert(await page.getByLabel('样本标的').inputValue() === '600000.SH', 'conflict must preserve input');
  assert(!(await (await fetch(control + '/state')).json()).keyConfigured, 'conflict saved a key');
  await page.getByRole('button', { name: '关闭窗口' }).click(); await page.getByRole('button', { name: /研究源/ }).click();
  await page.getByLabel('数据市场').waitFor(); await page.getByLabel('数据市场').selectOption('A');
  await page.getByLabel('研究数据源').selectOption('tickflow'); await page.getByLabel('数据源 API 密钥').fill('synthetic-ui-key');
  await page.getByRole('button', { name: '检查连接' }).click(); await page.getByText('样本检查通过').waitFor();
  await page.getByRole('button', { name: '保存已验证配置' }).click(); await page.getByText('数据源已保存。检查仅覆盖本次样本。').waitFor();
  const saved = await (await fetch(control + '/state')).json(); assert(saved.source === 'tickflow' && saved.keyConfigured, 'source or key not saved');
  await page.getByRole('button', { name: '关闭窗口' }).click(); await page.getByRole('button', { name: /研究源/ }).click();
  await page.getByLabel('数据源 API 密钥').waitFor(); assert(await page.getByLabel('数据源 API 密钥').inputValue() === '', 'saved key was displayed');
  await setMode('unavailable');
  await page.getByRole('button', { name: '移除本机保存的密钥' }).click();
  await page.getByText(/未保存的草稿将被放弃/).waitFor();
  await page.getByRole('button', { name: '确认移除密钥' }).click();
  await page.getByText('本机密钥已移除。当前数据源未改变；环境变量如有凭据仍会生效。').waitFor();
  const removed = await (await fetch(control + '/state')).json();
  assert(removed.source === 'tickflow' && !removed.keyConfigured && removed.checks === saved.checks, 'removal changed source or contacted provider');
  await page.getByRole('button', { name: '关闭窗口' }).click(); await page.getByRole('button', { name: /研究源/ }).click();
  await page.getByLabel('数据源 API 密钥').waitFor();
  await page.getByRole('button', { name: '移除本机保存的密钥' }).click();
  await page.getByRole('button', { name: '确认移除密钥' }).click();
  await page.getByText('该数据源没有本机保存的密钥。').waitFor();
  // Synthetic RPC replies exercise the new panel mode without provider calls or credentials.
  let starts = 0, previews = 0, job, releasePreview;
  const fullFields = ['prev_close', 'change_pct', 'change_amount', 'amplitude', 'ma5', 'ma10', 'ma20', 'ma30', 'ma60',
    'ema5', 'ema10', 'ema20', 'ema30', 'ema60', 'macd_dif', 'macd_dea', 'macd_hist', 'boll_upper', 'boll_lower',
    'kdj_k', 'kdj_d', 'kdj_j', 'atr_14', 'vol_ma5', 'vol_ma10', 'vol_ratio_5d', 'high_60d', 'low_60d',
    'momentum_5d', 'momentum_10d', 'momentum_20d', 'momentum_30d', 'momentum_60d', 'annual_vol_20d', 'rsi_6', 'rsi_14', 'rsi_24'];
  await page.route('**/api/workbench/rpc', async route => {
    const payload = route.request().postDataJSON();
    if (payload.method === 'startObservationJob') {
      starts++;
      if (starts === 1) return route.fulfill({ status: 400, json: { ok: false, error: { code: 'INPUT_INVALID', message: 'synthetic old Host' } } });
      if (starts === 2) return route.abort('failed');
      if (starts !== 5) assert(JSON.stringify(payload.args[0]) === JSON.stringify({ dataset: 'daily', timeMode: 'trading-date', symbol: '600000.SH', startDate: '2024-01-02', endDate: '2024-01-03', adjustment: 'none' }), 'date request shape');
      const ref = starts === 6 ? null : { version: starts === 5 ? 1 : 2, revision: String(starts).repeat(64) };
      job = { id: '12345678-1234-1234-1234-123456789ab' + starts, request: payload.args[0], status: ref ? 'archived' : 'empty', cancelRequested: false,
        receipt: { source: 'tushare', endpoint: 'daily', observedAt: '2024-01-05T00:00:00Z', rowCount: ref ? 1 : 0, ref }, error: null };
      return route.fulfill({ status: 200, json: { ok: true, result: job } });
    }
    if (payload.method === 'readObservationJob' && job) return route.fulfill({ status: 200, json: { ok: true, result: job } });
    if (payload.method === 'readObservationIndicators') {
      previews++;
      const [archiveRef] = payload.args;
      assert(JSON.stringify(archiveRef) === JSON.stringify(job.receipt.ref), 'preview must use the exact active archive');
      if (previews === 1) return route.fulfill({ status: 404, json: { ok: false, error: { code: 'OBSERVATION_ARCHIVE_UNAVAILABLE', message: 'synthetic missing archive' } } });
      if (previews === 5) return route.fulfill({ status: 404, json: { ok: false, error: { code: 'METHOD_NOT_FOUND', message: 'synthetic older Host' } } });
      if (previews === 3) await new Promise(resolve => { releasePreview = resolve; });
      const date = '2024-01-02', revision = 'f9cb383c5918c6a88a412f3ce43d59fe81b94ccc';
      const values = Object.assign(Object.fromEntries(fullFields.map(field => [field, null])),
        { prev_close: 11.28, change_pct: 0, change_amount: 0, amplitude: 0.0125, ma5: 10.82, ema5: 10.88, atr_14: 3, rsi_14: 0 });
      return route.fulfill({ status: 200, json: { ok: true, result: { archiveRef,
        formula: { version: 1, revision },
        input: { symbol: previews === 6 ? '600519.SH' : '600000.SH', source: 'tushare', adjustment: 'none',
          firstTradeDate: date, lastTradeDate: previews === 7 ? '2024-01-03' : date },
        rows: [{ date, rsi6: 0, rsi14: 0, rsi24: 0, atr14: 3 }],
        ...(previews === 2 ? { daily: { producer: 'whyj', formula: { id: 'tsp_daily_ohlcv', version: 1, revision },
          fields: fullFields, rows: [{ date, values }] } } : {}) } } });
    }
    return route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('采集数据类型').selectOption('daily-date');
  await page.getByLabel('采集标的代码').fill('600000.SH');
  await page.getByLabel('采集开始日期').fill('2024-01-02'); await page.getByLabel('采集结束日期').fill('2024-01-03');
  await page.getByText('交易日模式支持 TickFlow 和 Tushare', { exact: false }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: output + '/trading-date-wide.png' });
  await page.getByRole('button', { name: '开始采集' }).click();
  await page.getByRole('alert').filter({ hasText: '当前服务版本不支持此模式' }).waitFor();
  assert(starts === 1, 'old Host rejection must not retry');
  assert(await page.getByRole('button', { name: '开始采集' }).isEnabled(), 'definite rejection may be retried explicitly');
  await page.getByRole('alert').scrollIntoViewIfNeeded(); await page.screenshot({ path: output + '/trading-date-rejected.png' });
  await page.getByRole('button', { name: '开始采集' }).click();
  await page.getByRole('alert').filter({ hasText: '无法确认交易日任务是否已启动' }).waitFor();
  assert(starts === 2 && await page.getByRole('button', { name: '开始采集' }).isDisabled(), 'ambiguous start must block resubmission');
  await page.getByRole('alert').scrollIntoViewIfNeeded(); await page.screenshot({ path: output + '/trading-date-unknown.png' });
  await page.getByRole('button', { name: '我已核实，允许重新采集' }).click();
  await page.getByRole('button', { name: '开始采集' }).click();
  await page.getByText('归档引用（版本 2）', { exact: false }).waitFor();
  assert(starts === 3, 'only explicit retries may start a new job');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText('归档引用（版本 2）', { exact: false }).scrollIntoViewIfNeeded();
  assert(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'trading-date narrow page overflow');
  await page.screenshot({ path: output + '/trading-date-narrow.png' });

  const previewAction = page.getByRole('button', { name: '预览日线指标' });
  const preview = page.getByRole('region', { name: '日线指标预览' });
  assert(previews === 0, 'archiving must not automatically request a preview');
  await previewAction.click();
  const retry = page.getByRole('button', { name: '重试指标预览' });
  await retry.waitFor();
  await retry.scrollIntoViewIfNeeded();
  await page.screenshot({ path: output + '/indicator-unavailable.png' });
  await retry.click();
  await preview.waitFor();
  assert(await preview.evaluate(element => document.activeElement === element), 'focus did not follow the preview action');
  assert(await preview.locator('dd').count() === 37, 'all 37 daily fields must be accessible');
  assert(await preview.getByText('0%', { exact: true }).isVisible(), 'numeric zero must remain visible');
  assert((await preview.innerText()).includes('WhyJ 计算') && (await preview.innerText()).includes('数据源 tushare'), 'show provenance');
  assert((await preview.innerText()).includes('历史覆盖和 K 线最终状态未知'), 'show evidence limits');
  assert(starts === 3 && previews === 2, 'preview retries must not recollect');
  const averages = preview.locator('summary').filter({ hasText: /^均线$/ });
  await averages.focus(); await page.keyboard.press('Enter');
  assert(await preview.getByText('MA 20', { exact: true }).isVisible(), 'keyboard did not expand moving averages');
  assert(await preview.locator('details[open]').getByText('—', { exact: true }).count() > 0, 'warm-up null must remain unavailable');
  await preview.locator('summary').filter({ hasText: /^振荡指标$/ }).click();
  const rsi = preview.getByRole('button', { name: 'RSI 14', exact: true });
  await rsi.press('Enter');
  const note = preview.locator('.indicator-reading');
  assert((await note.innerText()).includes('归档首条按公式初始化为 0') && (await note.innerText()).includes('无量纲'), 'initial RSI and unit');
  assert(starts === 3 && previews === 2, 'reading a field must not recollect or replay');
  await rsi.press('Enter');
  await preview.locator('summary').filter({ hasText: /^振荡指标$/ }).click();
  await preview.scrollIntoViewIfNeeded();
  assert(await page.locator('.settings-main').evaluate(element => element.scrollWidth <= element.clientWidth), 'indicator preview narrow overflow');
  await page.screenshot({ path: output + '/indicator-narrow.png' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: output + '/indicator-wide.png' });
  const filter = preview.getByRole('searchbox', { name: '搜索指标' });
  await filter.fill('rsi');
  assert(await preview.locator('dd').count() === 3 && await rsi.isVisible(), 'search across all archived fields');
  await rsi.press('Enter');
  assert((await note.innerText()).includes('无量纲'), 'filtered field details');
  await preview.getByLabel('指标分组').selectOption('volume');
  assert(await preview.getByText('没有匹配的指标').isVisible(), 'group and name filter combine');
  await filter.fill('均量');
  assert(await preview.locator('dd').count() === 2, 'Chinese name filter');
  await preview.getByRole('button', { name: '清除筛选' }).click();
  assert(await preview.locator('dd').count() === 37 && starts === 3 && previews === 2, 'local filter retains all data without RPC');

  const start = page.getByRole('button', { name: '开始采集' });
  await start.click();
  await page.locator('.observation-ref code').filter({ hasText: '4'.repeat(64) }).waitFor();
  await previewAction.click();
  await page.getByText('正在计算已归档日线。').waitFor();
  await page.getByLabel('采集数据类型').selectOption('daily');
  await start.click();
  await page.getByText('归档引用（版本 1）', { exact: false }).waitFor();
  const late = page.waitForResponse(response => response.request().postDataJSON()?.method === 'readObservationIndicators');
  assert(typeof releasePreview === 'function', 'late preview was not requested');
  releasePreview();
  await late;
  assert(await preview.count() === 0 && await previewAction.count() === 0, 'late preview became visible for a v1 archive');

  await page.getByLabel('采集数据类型').selectOption('daily-date');
  await start.click();
  await page.getByText('未返回数据', { exact: true }).waitFor();
  assert(await previewAction.count() === 0, 'empty archive offered a preview');
  await start.click();
  await previewAction.click();
  await preview.waitFor();
  assert((await preview.locator('dd').allTextContents()).join(',') === '0.00,0.00,0.00,3.00', 'older Host latest four indicator values');
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: output + '/indicator-old-host.png' });
  await start.click();
  await previewAction.click();
  await page.getByText('当前服务版本不支持日线指标预览。').waitFor();
  assert(await start.isEnabled() && starts === 8 && previews === 5, 'older Host preview broke collection');
  await start.click();
  await previewAction.click();
  await retry.waitFor();
  assert(await preview.count() === 0 && previews === 6, 'another symbol must not be shown in this archive');
  await retry.click();
  await retry.waitFor();
  assert(await preview.count() === 0 && previews === 7 && starts === 9, 'conflicting data dates must fail without recollection');
  assert(!pageErrors.length, 'unexpected page errors: ' + pageErrors.join('; '));
  return { synthetic: true, checks: saved.checks, screenshots: ['source-wide.png', 'source-narrow.png', 'source-old-host.png', 'trading-date-wide.png', 'trading-date-rejected.png', 'trading-date-unknown.png', 'trading-date-narrow.png', 'indicator-unavailable.png', 'indicator-narrow.png', 'indicator-wide.png', 'indicator-old-host.png'], expectedConflict: true };
}
