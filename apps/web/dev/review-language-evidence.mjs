import { join } from 'node:path';
import assert from 'node:assert/strict';

export async function newChineseContext(browser, options) {
  const context = await browser.newContext(options);
  await context.addInitScript(() => {
    if (window.top !== window || !['http:', 'https:', 'app:'].includes(location.protocol)) return;
    const key = 'whyj:client-settings:1';
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ language: 'zh-CN' }));
  });
  return context;
}

async function exercisePreferenceFeedback(page, screenshot) {
  const button = page.getByRole('button', { name: 'Interface settings', exact: true });
  const font = page.getByLabel('Message font size');
  const status = page.locator('.settings-dialog [role="status"]');
  const draft = page.locator('#input');
  let submits = 0;
  page.on('request', request => {
    if (request.url().endsWith('/api/workbench/rpc') && request.postDataJSON()?.method === 'submit') submits++;
  });
  const check = async (expected, capture) => {
    assert.equal(await status.innerText(), expected);
    assert.ok(await status.evaluate(node => {
      const { top, bottom, left, right } = node.getBoundingClientRect();
      const panel = node.closest('dialog').getBoundingClientRect();
      return top >= panel.top && bottom <= panel.bottom && left >= 0 && right <= innerWidth && bottom <= innerHeight;
    }));
    await screenshot(capture);
  };
  await draft.fill('Unsent draft');
  await button.click();
  await check('Changes apply immediately.', 'preferences-initial');
  await font.selectOption('18');
  await check('Saved on this device.', 'preferences-saved');
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'whyj:client-settings:1') {
        Storage.prototype.setItem = write;
        throw new DOMException('Test write denied', 'QuotaExceededError');
      }
      return write.call(this, key, value);
    };
  });
  await font.selectOption('13');
  const warning = 'Could not save settings. They apply until this window closes.';
  await check(warning, 'preferences-error');
  assert.equal(await page.locator('.reading-preview').evaluate(el => getComputedStyle(el).fontSize), '13px');
  const persisted = () => page.evaluate(() => JSON.parse(localStorage.getItem('whyj:client-settings:1')).fontSize);
  assert.equal(await persisted(), 18);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Interface settings');
  assert.equal(await draft.inputValue(), 'Unsent draft');
  await button.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await check(warning, 'preferences-error-narrow');
  await page.getByLabel('Language', { exact: true }).selectOption('zh-CN');
  await check('已保存在当前客户端。', 'preferences-recovered-narrow');
  assert.equal(await persisted(), 13);
  await page.keyboard.press('Escape');
  assert.equal(await draft.inputValue(), 'Unsent draft');
  assert.equal(submits, 0);
}

export async function captureLanguages(browser, origin, output, disconnected) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    const input = page.locator('#input');
    const screenshot = name => page.screenshot({ path: join(output, name + '.png'), scale: 'css' });
    await page.goto(origin);
    await page.locator('#input:enabled').waitFor();
    await page.getByRole('button', { name: 'Market Overview', exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    const commandDescriptions = page.locator('#cmdMenu [role="option"] small');
    await input.fill('/');
    await commandDescriptions.nth(5).waitFor();
    assert.equal(await commandDescriptions.count(), 6);
    assert.ok((await commandDescriptions.allTextContents()).every(text => !/\p{Script=Han}/u.test(text)));
    await screenshot('language-commands-en');
    await input.fill('Existing draft');
    await page.getByRole('button', { name: 'Interface settings', exact: true }).click();
    const language = page.getByLabel('Language', { exact: true });
    await language.waitFor();
    assert.deepEqual(await language.locator('option').allTextContents(), ['English', '简体中文']);
    await screenshot('language-en-wide');
    await language.selectOption('zh-CN');
    await page.getByLabel('语言', { exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
    await page.keyboard.press('Escape');
    assert.equal(await input.inputValue(), 'Existing draft');
    await input.fill('/config');
    await commandDescriptions.filter({ hasText: /^界面与连接设置$/ }).waitFor();
    await screenshot('language-commands-zh');
    await input.press('Tab');
    assert.equal(await input.inputValue(), '/config ');
    await input.press('Enter');
    await page.getByLabel('语言', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.reload();
    await page.getByRole('button', { name: '行情概览', exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
    await screenshot('language-zh-wide');
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole('button', { name: '界面设置', exact: true }).click();
    await screenshot('language-zh-narrow');
    await page.getByLabel('语言', { exact: true }).selectOption('en');
    await language.waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await screenshot('language-en-narrow');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1280, height: 720 });
    await exercisePreferenceFeedback(page, screenshot);
    if (disconnected) {
      await page.goto(disconnected);
      await page.getByRole('alert').filter({ hasText: 'The workbench is disconnected' }).waitFor();
      assert.equal(await input.isDisabled(), true);
      await screenshot('language-en-disconnected');
    }
    return { result: 'passed', languages: ['en', 'zh-CN'], viewports: [1280, 390] };
  } finally { await context.close(); }
}
