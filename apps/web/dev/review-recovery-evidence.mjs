import { newChineseContext } from "./review-language-evidence.mjs";
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { HOST_PROTOCOL_VERSION, HOST_SERVICE_CONTRACT_VERSION } from '../../../src/types/workbench-host.ts';

// Screenshot actual production components with an isolated, deterministic Host adapter.
export async function captureRecovery({ browser, output }) {
  const results = [];
  for (const scenario of ['interrupted', 'interrupted-en', 'cancelled', 'failed', 'settled', 'needs_input']) {
    const [state, english] = scenario.split('-');
    for (const [label, width, height] of [['wide', 1440, 900], ['narrow', 390, 844]]) {
      const options = { viewport: { width, height }, ...(state === 'interrupted' && { recordVideo: { dir: join(output, 'recovery-video'), size: { width, height } } }) };
      const context = await (english ? browser.newContext(options) : newChineseContext(browser, options));
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.addInitScript(({ initialState, protocolVersion, serviceContractVersion }) => {
          const original = window.fetch.bind(window);
          const identity = { workspaceId: 'fixture-workspace', sessionId: 'fixture-session', runId: 'fixture-run' };
          const market = { refreshedAt: '', quotes: [], source: { provider: null, updatedAt: null, available: 0, total: 0 } };
          const output = { conclusion: { statement: null, confidence: null, boundary: null, settled: false }, evidence: [], artifacts: [] };
          const snapshot = { identity, revision: 2, state: initialState, turns: [
            { id: 'fixture-run-user', role: 'user', blocks: [{ type: 'markdown', id: 'm0', revision: 1, text: '这是隔离验证的示例问题。' }], state: 'settled', at: '2026-10-29T00:00:00Z' },
            { id: 'fixture-run-assistant', role: 'assistant', blocks: [{ type: 'markdown', id: 'm0', revision: 1, text: '之前的部分回答已保存。' }], state: initialState, at: '2026-10-29T00:00:00Z' },
          ], recovery: { runId: identity.runId, unconfirmedTools: initialState === 'interrupted' ? 0 : 1, acknowledgementRequired: true }, market, output };
          const other = { ...snapshot, identity: { ...identity, sessionId: 'other', runId: 'other-run' }, state: 'settled', recovery: undefined };
          window.fixtureCalls = { submits: 0, acknowledgements: 0, continuations: [] };
          window.fetch = async (input, init = {}) => {
            const url = new URL(typeof input === 'string' ? input : input.url || input.href, location.href);
            if (!url.pathname.startsWith('/api/workbench/')) return original(input, init);
            if (url.pathname.endsWith('/bootstrap')) return Response.json({ version: 1, protocolVersion, serviceContractVersion, token: 'a'.repeat(64) });
            if (url.pathname.endsWith('/events')) return new Response(new ReadableStream({ async start(controller) {
              await window.reconnecting;
              window.disconnect = () => {
                window.reconnecting = new Promise(resolve => { window.reconnect = resolve; });
                controller.close();
              };
              controller.enqueue(new TextEncoder().encode('data: {"type":"ready","workspaceId":"fixture-workspace"}\n\n'));
            } }), { headers: { 'content-type': 'text/event-stream' } });
            const { method, args } = JSON.parse(init.body); let result;
            if (method === 'identity') result = identity;
            else if (method === 'workspaces') result = [
              { ...identity, name: '中断恢复示例', code: '', state: initialState, runCount: 1 },
              { ...other.identity, name: '另一个会话', code: '', state: other.state, runCount: 1 },
            ];
            else if (method === 'preferences') result = { model: '受控示例', source: 'none', portfolio: '' };
            else if (method === 'session') result = args[0] === 'other' ? other : snapshot;
            else if (method === 'market' || method === 'refreshMarket') result = market;
            else if (method === 'acknowledgeInterruption') {
              window.fixtureCalls.acknowledgements++;
              if (['interrupted', 'failed'].includes(initialState)) await new Promise(resolve => { window.confirmReview = resolve; });
              snapshot.revision++; snapshot.recovery.acknowledgementRequired = false; result = null;
            } else if (method === 'continue') {
              window.fixtureCalls.continuations.push(args[0]);
              return Response.json({ ok: false, error: { message: '上次运行的工具记录不完整或存在歧义，不能安全继续。请核对原记录后明确提交新问题。' } }, { status: 409 });
            } else if (['submit', 'followup', 'cancel'].includes(method)) { window.fixtureCalls.submits++; throw new Error('Unexpected submission in visual fixture'); }
            else throw new Error('Unexpected fixture method: ' + method);
            return Response.json({ ok: true, result });
          };
        }, { initialState: state, protocolVersion: HOST_PROTOCOL_VERSION, serviceContractVersion: HOST_SERVICE_CONTRACT_VERSION });
        await page.route('http://127.0.0.1:4177/', async route => {
          const response = await route.fetch();
          const body = (await response.text()).replace('</head>', '<meta name="whyj-workbench-host" content="1"></head>');
          await route.fulfill({ response, body });
        });
        await page.goto('http://127.0.0.1:4177/', { waitUntil: 'networkidle' });
        const capture = step => page.screenshot({ path: join(output, `recovery-${scenario}-${label}-${step}.png`), scale: 'css' });
        const panel = page.locator('#composer').getByRole('region', { name: english ? 'Research recovery' : '研究恢复' });
        await panel.waitFor();
        assert.equal(await page.locator('.recovery-notice').count(), 1);
        if (state === 'interrupted') await panel.getByText(english ? 'The record is incomplete' : '执行记录不完整，无法确认工具是否运行').waitFor();
        else {
          await panel.getByText(state === 'cancelled' ? '研究已请求停止，工具结果待核对' : '工具结果待核对', { exact: true }).waitFor();
          await panel.getByText('1 次工具调用的结果待核对').waitFor();
        }
        const input = page.locator('textarea#input'), send = page.locator('#send');
        let draft = '保留的未发送草稿';
        await input.fill(draft);
        assert.ok(await send.isDisabled());
        const button = panel.getByRole('button', { name: english ? "I've reviewed" : '我已核对' });
        const later = panel.getByRole('button', { name: english ? 'Review later' : '稍后核对' });
        const resume = panel.getByRole('button', { name: english ? 'Resume research' : '继续未完成的研究' });
        await input.press('Shift+Tab');
        assert.ok(await later.evaluate(element => element === document.activeElement));
        await later.press('Enter');
        const reopen = panel.getByRole('button', { name: english ? 'Review required · Expand' : '待核对 · 展开' });
        await reopen.waitFor();
        assert.ok(await reopen.evaluate(element => element === document.activeElement));
        await input.press('Enter');
        assert.ok(await send.isDisabled() && !await resume.count());
        if (state === 'interrupted') await capture('deferred');
        await input.press('Shift+Tab'); await reopen.press('Enter'); await later.press('Shift+Tab');
        assert.ok(await button.evaluate(element => element === document.activeElement));
        assert.equal(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), true);
        await capture('before');
        if (state === 'cancelled') await button.dblclick();
        else await button.press('Enter');
        if (state === 'interrupted') {
          await page.waitForFunction(() => !!window.confirmReview);
          assert.ok(await send.isDisabled() && !await resume.count());
          await capture('pending');
          await page.evaluate(() => window.confirmReview());
        }
        if (state === 'failed') {
          const select = async name => {
            if (!await page.locator('#projects').isVisible()) await page.locator('#projectSwitch').click();
            await page.locator('.session-select').filter({ hasText: name }).press('Enter');
            await page.locator('#sessionTitle').filter({ hasText: name }).waitFor();
            await page.locator('#input:focus').waitFor();
          };
          await page.waitForFunction(() => !!window.confirmReview);
          await select('另一个会话'); await input.fill('第二条草稿');
          await page.evaluate(() => window.confirmReview());
          await capture('other-session');
          assert.equal(await input.inputValue(), '第二条草稿');
          assert.equal(await panel.count(), 0);
          await select('中断恢复示例');
        }
        await button.waitFor({ state: 'hidden' });
        if (state === 'interrupted') await panel.getByText(english ? 'Ask a follow-up question' : '可以继续提问，或新建研究。').waitFor();
        await page.locator('#send:enabled').waitFor();
        assert.ok(await input.evaluate(element => element === document.activeElement));
        assert.equal(await input.inputValue(), draft);
        await input.dispatchEvent('compositionstart');
        await input.dispatchEvent('keydown', { key: 'Enter' });
        await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229 });
        await input.dispatchEvent('compositionend');
        await capture('after');
        if (state === 'interrupted') {
          await page.evaluate(() => window.disconnect());
          await page.locator('#composer-hint').filter({ hasText: english ? 'Reconnect to send' : '重新连接后才能发送' }).waitFor();
          draft += ' · 离线';
          await input.fill(draft); await input.press('Enter');
          assert.ok(await send.isDisabled() && await resume.isDisabled());
          await capture('offline');
          await page.evaluate(() => window.reconnect());
          await page.locator('#send:enabled').waitFor();
          assert.equal(await input.inputValue(), draft);
          assert.equal((await page.evaluate(() => window.fixtureCalls.continuations)).length, 0);
          await resume.press('Enter');
          await panel.getByRole('alert').filter({ hasText: english ? 'tool record is incomplete' : '上次运行的工具记录不完整' }).waitFor();
          assert.equal(await input.inputValue(), draft);
          await capture('resume-refused');
        }
        const calls = await page.evaluate(() => window.fixtureCalls);
        assert.equal(calls.submits, 0); assert.equal(calls.acknowledgements, 1);
        assert.equal(calls.continuations.length, state === 'interrupted' ? 1 : 0);
        if (calls.continuations.length) {
          const { previousRunId, expectedRevision, text } = calls.continuations[0];
          assert.equal(previousRunId, 'fixture-run'); assert.equal(expectedRevision, 3); assert.equal(text, undefined);
        }
        assert.ok(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= innerWidth));
        assert.deepEqual(errors, []);
        results.push({ state, language: english ? 'en' : 'zh-CN', viewport: [width, height], draftPreserved: true, submitCount: calls.submits,
          acknowledgementCount: calls.acknowledgements, refusedContinuations: calls.continuations.length, errors });
      } finally { await context.close(); }
    }
  }
  return { adapter: 'synthetic Host', results };
}
