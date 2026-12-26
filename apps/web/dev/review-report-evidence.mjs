import { capturePinnedReport } from "./review-pinned-evidence.mjs";
import { newChineseContext } from "./review-language-evidence.mjs";
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Synthetic Host and report: no personal workspace, provider or credentials.
export async function captureReport({ browser, output, root }) {
  const local = join(root, 'output/playwright/report-ui'), directory = join(output, 'report');
  await Promise.all([mkdir(local, { recursive: true }), mkdir(directory, { recursive: true })]);
  const child = spawn('bun', ['run', 'tests/app/dev/report-preview-fixture.ts', '--daily'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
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
    const previewRequests = [];
    const trackPreview = request => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && (url.origin !== fixture.origin || /echarts|zrender/i.test(url.pathname)
        || !request.isNavigationRequest() && request.frame().url().startsWith('blob:'))) previewRequests.push(url.href);
    };
    page.on('request', trackPreview);
    const interaction = await (await run('report-interaction-evidence.cjs'))(page, directory);
    const original = await readFile(join(local, 'original.html'));
    if (createHash('sha256').update(original).digest('hex') !== fixture.htmlSha256) throw new Error('Archived HTML bytes changed');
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
    page.off('request', trackPreview);
    if (previewRequests.length) throw new Error('Unexpected report requests: ' + JSON.stringify(previewRequests));
    const security = await (await run('report-security-evidence.cjs'))(page, directory);
    const pinned = await capturePinnedReport(browser, fixture, directory);
    return { synthetic: true, pinned, interaction, security, languageSwitchPreservesReport: true, archivedDownloadVerified: true, previewRequests };
  } finally {
    await context?.close();
    if (!exited) child.kill('SIGTERM');
    await closed;
  }
}
