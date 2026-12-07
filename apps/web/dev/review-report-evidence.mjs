import { newChineseContext } from "./review-language-evidence.mjs";
import { spawn } from 'node:child_process';
import { cp, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Synthetic Host and report: no personal workspace, provider or credentials.
export async function captureReport({ browser, output, root }) {
  const local = join(root, 'output/playwright/report-ui'), directory = join(output, 'report');
  await Promise.all([mkdir(local, { recursive: true }), mkdir(directory, { recursive: true })]);
  const child = spawn('bun', ['run', 'tests/app/dev/report-preview-fixture.ts'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '', exited = false;
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const closed = new Promise(resolve => child.once('close', () => { exited = true; resolve(); }));
  child.on('error', error => { logs += String(error); });
  let context;
  try {
    let fixture;
    for (let i = 0; i < 300 && !fixture; i++) {
      for (const line of logs.split(/\r?\n/)) {
        try { const value = JSON.parse(line); if (value.origin && value.identity) fixture = value; } catch { /* Wait for the fixture receipt. */ }
      }
      if (exited) throw new Error('Synthetic Host exited: ' + logs);
      if (!fixture) await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!fixture) throw new Error('Synthetic Host did not become ready: ' + logs);
    context = await newChineseContext(browser, { viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage(); await page.goto(fixture.origin);
    await page.getByRole('button', { name: '研究成果', exact: true }).waitFor();
    await page.getByTitle('展开会话侧栏', { exact: true }).click();
    await page.locator('.session-select').filter({ hasText: '报告体验 · 合成研究' }).click();
    await page.waitForFunction(() => document.querySelector('#sessionTitle')?.textContent?.includes('报告体验 · 合成研究'));
    const run = async name => (0, eval)(await readFile(join(root, 'apps/web/dev', name), 'utf8'));
    const interaction = await (await run('report-interaction-evidence.cjs'))(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.frameLocator('iframe[title="隔离交互报告"]').frameLocator('iframe[title="报告正文"]').locator('body').evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(directory, '00-report-overview.png'), scale: 'css' });
    const report = page.locator('.report-view');
    const shell = report.frameLocator('.report-frame');
    const content = shell.locator('#report');
    const originalPreview = await content.getAttribute('src');
    let reads = 0;
    const countRead = request => { if (new URL(request.url()).pathname === '/api/workbench/report') reads++; };
    page.on('request', countRead);
    try {
      await report.getByText('版本与内容校验', { exact: true }).click();
      await report.locator('.report-digests').getByText(/\d 字节$/).waitFor();
      await page.getByRole('button', { name: '界面设置', exact: true }).click();
      await page.getByLabel('语言', { exact: true }).selectOption('en');
      await page.getByLabel('Language', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await report.getByRole('status').filter({ hasText: 'Sandboxed preview' }).waitFor();
      await shell.locator('html[lang="en"]').waitFor({ state: 'attached' });
      await shell.locator('#report[title="Report content"]').waitFor({ state: 'attached' });
      await report.locator('.report-digests').getByText(/\d bytes$/).waitFor();
      await page.screenshot({ path: join(directory, '01-report-language-en.png'), scale: 'css' });
      await page.getByRole('button', { name: 'Interface settings', exact: true }).click();
      await page.getByLabel('Language', { exact: true }).selectOption('zh-CN');
      await page.getByLabel('语言', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await report.getByRole('status').filter({ hasText: '隔离交互预览' }).waitFor();
      await shell.locator('#report[title="报告正文"]').waitFor({ state: 'attached' });
      await report.locator('.report-digests').getByText(/\d 字节$/).waitFor();
      if (reads || await content.getAttribute('src') !== originalPreview) throw new Error('Language switch recreated the report');
      await page.screenshot({ path: join(directory, '02-report-language-zh.png'), scale: 'css' });
      await report.getByText('版本与内容校验', { exact: true }).click();
    } finally { page.off('request', countRead); }
    const security = await (await run('report-security-evidence.cjs'))(page, directory);
    for (const name of ['04-wide-chart.png', '05-medium.png', '06-narrow-chart.png']) await cp(join(local, name), join(directory, name));
    return { synthetic: true, interaction, security, languageSwitchPreservesReport: true };
  } finally {
    await context?.close();
    if (!exited) child.kill('SIGTERM');
    await closed;
  }
}
