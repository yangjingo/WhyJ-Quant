import { newChineseContext } from "./review-language-evidence.mjs";
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function captureModelSettings({ browser, output, root }) {
  const directory = join(output, 'model-settings'); await mkdir(directory, { recursive: true });
  const child = spawn('bun', ['run', 'tests/app/dev/model-settings-fixture.ts'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '', exited = false; child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  const closed = new Promise(resolve => child.once('close', () => { exited = true; resolve(); }));
  child.on('error', error => { logs += String(error); });
  let context;
  try {
    let fixture;
    for (let i = 0; i < 300 && !fixture; i++) {
      for (const line of logs.split(/\r?\n/)) { try { const value = JSON.parse(line); if (value.origin && value.control && value.synthetic) fixture = value; } catch { /* Wait for the receipt. */ } }
      if (exited) throw new Error('Synthetic model Host exited: ' + logs);
      if (!fixture) await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!fixture) throw new Error('Synthetic model Host did not become ready: ' + logs);
    context = await newChineseContext(browser, { viewport: { width: 1440, height: 900 }, recordVideo: { dir: join(directory, 'video') } });
    const page = await context.newPage(); await page.goto(fixture.origin);
    const run = (0, eval)(await readFile(join(root, 'apps/web/dev/model-settings-evidence.cjs'), 'utf8'));
    try { return await run({ page, control: fixture.control, output: directory }); }
    catch (error) { await page.screenshot({ path: join(directory, 'failure.png') }); throw error; }
  } finally {
    await context?.close(); if (!exited) child.kill('SIGTERM'); await closed;
  }
}
