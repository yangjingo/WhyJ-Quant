import assert from 'node:assert/strict';
import test from 'node:test';
import { eligiblePullRequest, reviewBody, reviewDiff, route } from './kimi-pr-review.mjs';

const credentials = { baseUrl: 'https://gateway.example/v1', apiKey: 'fixture-key' };
const diff = 'diff --git a/widget.ts b/widget.ts\n+ return null;';
const frame = (model, delta, finish_reason) => JSON.stringify({ model, choices: [{ delta, finish_reason }] });
const stream = (...frames) => new Response(frames.map(frame => 'data: ' + frame + '\n\n').join(''), {
  headers: { 'content-type': 'text/event-stream' }
});

test('uses the dedicated Kimi route and assembles only complete final content', async () => {
  const result = await reviewDiff(diff, {
    ...credentials,
    fetchResponse: async (url, request) => {
      assert.equal(url.href, 'https://gateway.example/v1/chat/completions');
      assert.equal(request.redirect, 'error');
      const body = JSON.parse(request.body);
      assert.equal(body.model, route);
      assert.deepEqual(body.thinking, { type: 'disabled' });
      assert.deepEqual(body.stop, ['\nEND_KIMI_REVIEW']);
      assert.ok(body.messages[0].content.includes(diff));
      assert.ok(!request.body.includes(credentials.apiKey));
      return stream(
        frame('kimi-k3.1-pro', { reasoning_content: 'hidden' }, null),
        frame('kimi-k3.1-pro', { content: 'No actionable findings.\nEND_KIMI_REVIEW' }, 'stop'),
        '[DONE]'
      );
    }
  });
  assert.equal(result.body, 'No actionable findings.');
  assert.equal(result.model, 'kimi-k3.1-pro');
  assert.match(reviewBody(result, 'a'.repeat(40), credentials), /Coverage: full diff/);
  assert.ok(!reviewBody({ ...result, body: 'fixture-key @user' }, 'a'.repeat(40), credentials).includes('@user'));
  assert.ok(!reviewBody({ ...result, body: 'fixture-key' }, 'a'.repeat(40), credentials).includes('fixture-key'));
});

test('rejects model substitution, truncated output, and non-stream responses', async () => {
  for (const [response, pattern] of [
    [stream(frame('substituted-model', { content: 'wrong model' }, 'stop')), /unexpected model/],
    [stream(frame('kimi-k3.1-pro', { content: 'truncated' }, 'length')), /complete review/],
    [new Response('rate exceeded', { status: 429 }), /HTTP 429/],
    [new Response('{}'), /streaming response/]
  ]) {
    await assert.rejects(reviewDiff(diff, { ...credentials, fetchResponse: async () => response }), pattern);
  }
});

test('sends a diff exactly at the byte budget in full', async () => {
  const start = diff + '\n+';
  const boundary = start + '中'.repeat(Math.floor((48 * 1024 - Buffer.byteLength(start)) / 3));
  const exact = boundary + 'x'.repeat(48 * 1024 - Buffer.byteLength(boundary));
  const result = await reviewDiff(exact, {
    ...credentials,
    fetchResponse: async (_url, request) => {
      assert.ok(JSON.parse(request.body).messages[0].content.includes(exact));
      return stream(frame('kimi-k3.1-pro', { content: 'No findings.' }, 'stop'));
    }
  });
  assert.match(reviewBody(result, 'a'.repeat(40), credentials), /Coverage: full diff \(49152 bytes\)/);
});

test('reviews only complete file diffs that fit and identifies omitted files', async () => {
  const first = 'diff --git a/first.ts b/first.ts\n+' + 'x'.repeat(40 * 1024) + '\n';
  const oversized = 'diff --git a/large.ts b/large.ts\n+' + '中'.repeat(17_000) + '\n';
  const omitted = 'diff --git a/medium.ts b/medium.ts\n+' + 'x'.repeat(10 * 1024) + '\n';
  const last = 'diff --git a/last.ts b/last.ts\n+ return true;\n';
  let requests = 0;
  const result = await reviewDiff(first + oversized + omitted + last, {
    ...credentials,
    fetchResponse: async (_url, request) => {
      requests++;
      const message = JSON.parse(request.body).messages[0].content;
      assert.match(message, /partial diff.*do not assume omitted files are unchanged/);
      const text = message.split('\nBEGIN DIFF\n')[1].split('\nEND DIFF')[0];
      assert.equal(text, first + last);
      assert.ok(Buffer.byteLength(text) <= 48 * 1024);
      return stream(frame('kimi-k3.1-pro', { content: 'No actionable findings in the supplied diff.' }, 'stop'));
    }
  });
  assert.equal(requests, 1);
  const summary = reviewBody(result, 'a'.repeat(40), credentials);
  assert.match(summary, /Coverage: partial diff \(2 of 4 file diffs/);
  assert.match(summary, /b\/large.ts/);
  assert.match(summary, /b\/medium.ts/);
  assert.match(summary, /No actionable findings in the supplied diff/);
  assert.doesNotMatch(summary, /Coverage: full/);
});

test('reports a skipped review if no complete file diff fits or boundaries are unavailable', async () => {
  const guard = { ...credentials, fetchResponse: () => assert.fail('unexpected request') };
  for (const oversized of ['中'.repeat(17_000), diff + 'x'.repeat(48 * 1024)]) {
    const result = await reviewDiff(oversized, guard);
    assert.equal(result.coverage.kind, 'skipped');
    const summary = reviewBody(result, 'a'.repeat(40), guard);
    assert.match(summary, /Coverage: skipped.*48 KiB/);
    assert.doesNotMatch(summary, /No actionable findings/);
  }
});

test('rejects invalid inputs and credentials before sending a request', async () => {
  const guard = { ...credentials, fetchResponse: () => assert.fail('unexpected request') };
  await assert.rejects(reviewDiff('', guard), /readable diff/);
  await assert.rejects(reviewDiff(diff, { ...guard, baseUrl: 'http://gateway.example/v1' }), /HTTPS/);
  await assert.rejects(reviewDiff(diff, { ...guard, apiKey: '' }), /Secrets are missing/);
});

test('automatic reviews bind to same-repository ready PRs and the event head', () => {
  const baseRepo = 'owner/repo';
  const head = { repo: { full_name: baseRepo }, sha: 'one' };
  const pr = { base: { ref: 'main' }, state: 'open', draft: false, head };
  const options = { baseRepo, head: 'one', automatic: true };
  assert.equal(eligiblePullRequest(pr, options), true);
  assert.equal(eligiblePullRequest(pr, { ...options, head: 'old' }), false);
  assert.equal(eligiblePullRequest({ ...pr, draft: true }, options), false);
  assert.equal(eligiblePullRequest({ ...pr, state: 'closed' }, options), false);
  assert.equal(eligiblePullRequest({ ...pr, head: { ...head, repo: null } }, options), false);
  assert.equal(eligiblePullRequest({ ...pr, state: 'closed' }, { automatic: false }), true);
});
