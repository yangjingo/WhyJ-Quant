// CI-only browser acceptance. It never reads local settings or calls a paid model.
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { captureLanguages, newChineseContext } from './review-language-evidence.mjs';

const root = process.cwd(), output = resolve(root, 'output/web-react');
const runtime = process.env.WHYJ_BROWSER_RUNTIME;
if (!runtime) throw new Error('Set WHYJ_BROWSER_RUNTIME to the isolated Playwright package directory.');
const { chromium } = createRequire(join(resolve(runtime), 'package.json'))('playwright');
await mkdir(output, { recursive: true });
const children = [];
const startHost = (assets, argumentsList = [], entry = 'tests/app/dev/review-host-fixture.ts', cwd = root) => new Promise((resolve, reject) => {
  const child = spawn('bun', ['run', entry, ...argumentsList], {
    cwd, env: { ...process.env, WHYJ_REVIEW_WEB_ROOT: assets }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let text = '', logs = '';
  const timer = setTimeout(() => reject(new Error('Host fixture timeout: ' + logs)), 30_000);
  const closed = new Promise(done => child.once('close', (code) => {
    clearTimeout(timer);
    reject(new Error('Host fixture exited: ' + code + ' ' + logs));
    done();
  }));
  children.push({ child, closed });
  child.once('error', error => { clearTimeout(timer); reject(error); });
  child.stderr.on('data', data => { logs += data; });
  child.stdout.on('data', data => {
    text += data;
    const line = text.split('\n').find(value => value.startsWith('{"origin"'));
    if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
  });
});
const start = (directory, outDir, port) => {
  const child = spawn(process.execPath, [join(directory, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', outDir], { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  const closed = new Promise(done => child.once('close', done));
  let spawnError; child.on('error', error => { spawnError = error; logs += error.message; }); children.push({ child, closed });
  return async () => {
    for (let i = 0; i < 150; i++) {
      if (spawnError || child.exitCode !== null) throw new Error('Preview exited: ' + logs);
      try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return; } catch { /* Wait for actual readiness. */ }
      await new Promise(done => setTimeout(done, 100));
    }
    throw new Error('Preview did not become ready: ' + logs);
  };
};
let browser, context;
const receipt = { headSha: process.env.REVIEW_HEAD_SHA, baseSha: process.env.REVIEW_BASE_SHA,
  checkoutSha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  environment: { platform: process.platform, node: process.version }, data: 'normal builds, disconnected preview, and isolated Host with controlled provider data', captures: [] };
try {
  const web = resolve(root, 'apps/web');
  const baseline = process.env.WHYJ_REVIEW_BASE_ROOT;
  const [currentHost, baselineHost] = await Promise.all([
    startHost(join(web, 'dist')),
    baseline ? startHost(resolve(baseline, 'apps/web/dist'), [], undefined, baseline) : null,
    start(web, 'dist', 4177)(),
  ]);
  browser = await chromium.launch({ headless: true });
  receipt.languages = await captureLanguages(browser, currentHost.origin, output, 'http://127.0.0.1:4177/');
  context = await newChineseContext(browser, { permissions: ['clipboard-read', 'clipboard-write'], recordVideo: { dir: join(output, 'video'), size: { width: 1440, height: 960 } } });
  const page = await context.newPage();
  if (baselineHost) {
    for (const [width, height, name] of [[1440, 960, '00-before-wide'], [390, 844, '00-before-narrow']]) {
      await page.setViewportSize({ width, height }); await page.goto(baselineHost.origin);
      await page.locator('#input:enabled').waitFor(); await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(output, name + '.png'), scale: 'css' });
    }
  }
  // The existing trusted repository capture script is a function expression used by playwright-cli.
  const capture = (0, eval)(await readFile(join(web, 'dev/capture.cjs'), 'utf8'));
  receipt.frontend = await capture(page, currentHost, 'http://127.0.0.1:4177/');
  const observations = await startHost(join(web, 'dist'), ['--observations'], 'tests/app/dev/session-canvas-fixture.ts');
  receipt.session = await (await import('./review-session-language.mjs')).captureSessionLanguages(browser, observations.origin, output);
  const tspDaily = await startHost(join(web, 'dist'), ['--tsp-daily'], 'tests/app/dev/session-canvas-fixture.ts');
  receipt.tspDaily = await (await import('./review-tsp-daily-evidence.mjs')).captureTspDaily(browser, tspDaily.origin, output);
  const transcript = await startHost(join(web, 'dist'), ['--session-transcript']);
  const transcriptPage = await context.newPage();
  try {
    await transcriptPage.goto(transcript.origin + '/?control=' + encodeURIComponent(transcript.control));
    const captureTranscript = (0, eval)(await readFile(join(web, 'dev/session-transcript-evidence.cjs'), 'utf8'));
    receipt.transcript = await captureTranscript(transcriptPage);
  } finally { await transcriptPage.close(); }
  const hostCapture = join(web, 'dev/review-host-evidence.mjs');
  let hasHostCapture = false;
  try { await readFile(hostCapture); hasHostCapture = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (hasHostCapture) receipt.host = await (await import(pathToFileURL(hostCapture).href)).captureHost({ browser, output, root });
  receipt.actions = await (await import('./review-actions-evidence.mjs')).captureActions({ browser, output, root });
  const metadataHost = await startHost(join(web, 'dist'), ['--session-metadata']);
  receipt.sessionMetadata = await (await import('./review-session-metadata.mjs')).captureSessionMetadata(browser, metadataHost, output);
  const actionsHost = await startHost(join(web, 'dist'));
  receipt.sessionActions = await (await import('./review-session-actions.mjs')).captureSessionActions(browser, actionsHost, output);
  receipt.recovery = await (await import(pathToFileURL(join(web, 'dev/review-recovery-evidence.mjs')).href)).captureRecovery({ browser, output });
  receipt.thesis = await (await import('./review-thesis-evidence.mjs')).captureThesis({ browser, output, root });
  receipt.dataSource = await (await import('./review-data-source-evidence.mjs')).captureDataSource({ browser, output, root });
  receipt.modelSettings = await (await import('./review-model-settings-evidence.mjs')).captureModelSettings({ browser, output, root });
  receipt.report = await (await import('./review-report-evidence.mjs')).captureReport({ browser, output, root });
  receipt.result = 'passed';
} catch (error) { receipt.result = 'failed'; receipt.failure = String(error); throw error; }
finally {
  await context?.close(); await browser?.close();
  for (const { child } of children) { if (child.exitCode === null) child.kill('SIGTERM'); }
  await Promise.all(children.map(({ closed }) => closed));
  for (const name of (await readdir(output)).filter(name => name.endsWith('.png'))) {
    const bytes = await readFile(join(output, name)); receipt.captures.push({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  await writeFile(join(output, 'receipt.json'), JSON.stringify(receipt, null, 2));
}
