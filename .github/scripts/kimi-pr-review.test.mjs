import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { eligiblePullRequest, reviewBody, reviewComments, reviewDiff, route } from './kimi-pr-review.mjs';

const credentials = { baseUrl: 'https://gateway.example/v1', apiKey: 'fixture-key' };
const diff = [
  'diff --git a/widget.ts b/widget.ts',
  '--- a/widget.ts',
  '+++ b/widget.ts',
  '@@ -8,2 +8,3 @@',
  '   if (ready) {',
  '-    return calculate();',
  '+    return null;',
  '+    logResult();',
  '   }',
  '@@ -22 +23 @@',
  '-  finish();',
  '+  finish(false);'
].join('\n');
const emptyFinding = JSON.stringify({ finding: null });
const responseFor = finding => stream(frame('kimi-k3.1-pro', { content: JSON.stringify({ finding }) }, 'stop'));
const frame = (model, delta, finish_reason) => JSON.stringify({ model, choices: [{ delta, finish_reason }] });
const stream = (...frames) => new Response(frames.map(frame => 'data: ' + frame + '\n\n').join(''), {
  headers: { 'content-type': 'text/event-stream' }
});

test('uses the dedicated Kimi route and assembles only complete final content', async () => {
  const result = await reviewDiff(diff, {
    ...credentials,
    title: 'A changed symbol range',
    description: 'Untrusted PR description',
    fetchResponse: async (url, request) => {
      assert.equal(url.href, 'https://gateway.example/v1/chat/completions');
      assert.equal(request.redirect, 'error');
      const body = JSON.parse(request.body);
      assert.equal(body.model, route);
      assert.deepEqual(body.thinking, { type: 'disabled' });
      assert.deepEqual(body.stop, ['\nEND_KIMI_REVIEW']);
      const [system, user] = body.messages;
      assert.equal(system.role, 'system');
      assert.match(system.content, /P0, P1, and P2 functional regressions/);
      assert.match(system.content, /Preserve research selection/);
      assert.match(system.content, /Follow session events to their consumers/);
      assert.match(system.content, /Report Actionable Findings/);
      assert.doesNotMatch(system.content, /Untrusted PR description|widget\.ts/);
      assert.equal(user.role, 'user');
      assert.match(user.content, /Untrusted PR description|A changed symbol range/);
      assert.ok(user.content.includes(diff));
      assert.ok(!request.body.includes(credentials.apiKey));
      return stream(
        frame('kimi-k3.1-pro', { reasoning_content: 'hidden' }, null),
        frame('kimi-k3.1-pro', { content: emptyFinding + '\nEND_KIMI_REVIEW' }, 'stop'),
        '[DONE]'
      );
    }
  });
  assert.equal(result.body, 'No actionable findings in the supplied diff.');
  assert.deepEqual(reviewComments(result, credentials), []);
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
      assert.ok(JSON.parse(request.body).messages[1].content.includes(exact));
      return stream(frame('kimi-k3.1-pro', { content: emptyFinding }, 'stop'));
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
      const [system, { content: message }] = JSON.parse(request.body).messages;
      assert.match(system.content, /partial diff.*do not assume omitted files are unchanged/);
      const text = message.split('\nBEGIN DIFF\n')[1].split('\nEND DIFF')[0];
      assert.equal(text, first + last);
      assert.ok(Buffer.byteLength(text) <= 48 * 1024);
      return stream(frame('kimi-k3.1-pro', { content: emptyFinding }, 'stop'));
    }
  });
  assert.equal(requests, 1);
  const summary = reviewBody(result, 'a'.repeat(40), credentials);
  assert.match(summary, /Coverage: partial diff \(2 of 4 file diffs fully reviewed/);
  assert.match(summary, /b\/large.ts/);
  assert.match(summary, /b\/medium.ts/);
  assert.match(summary, /No actionable findings in the supplied diff/);
  assert.doesNotMatch(summary, /Coverage: full/);
});

test('reports a skipped review if no complete file diff fits or boundaries are unavailable', async () => {
  const guard = { ...credentials, fetchResponse: () => assert.fail('unexpected request') };
  for (const oversized of ['中'.repeat(17_000), 'diff --git a/oversized.ts b/oversized.ts\n+' + 'x'.repeat(48 * 1024)]) {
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


test('anchors one finding to the reviewed new-side line and redacts the comment', async () => {
  const finding = { path: 'widget.ts', line: 23, body: '[P2] finish(false) reports failure on success. fixture-key @user' };
  const result = await reviewDiff(diff, { ...credentials, fetchResponse: () => responseFor(finding) });
  const [{ body, ...anchor }] = reviewComments(result, credentials);
  assert.deepEqual(anchor, { path: 'widget.ts', line: 23, side: 'RIGHT' });
  assert.match(body, /finish\(false\) reports failure on success/);
  assert.doesNotMatch(body, /fixture-key|@user/);
  assert.match(reviewBody(result, 'a'.repeat(40), credentials), /widget\.ts:23/);
});

test('never anchors to context, removed, invented, or omitted lines', async () => {
  const omitted = [
    'diff --git a/large.ts b/large.ts',
    '--- a/large.ts',
    '+++ b/large.ts',
    '@@ -1,0 +1 @@',
    '+' + 'x'.repeat(48 * 1024)
  ].join('\n');
  for (const [path, line] of [['widget.ts', 8], ['widget.ts', 22], ['invented.ts', 9], ['large.ts', 1]]) {
    const finding = { path, line, body: '[P2] Verify the selected evidence.' };
    const result = await reviewDiff(diff + '\n' + omitted, { ...credentials, fetchResponse: () => responseFor(finding) });
    assert.deepEqual(reviewComments(result, credentials), []);
    assert.match(result.body, /outside the reviewed added lines/);
  }
});

test('rejects malformed structured findings without treating them as a clean review', async () => {
  for (const invalid of ['no JSON', '{"finding":{"path":"widget.ts","line":"9","body":"Bad coordinate"}}']) {
    await assert.rejects(
      reviewDiff(diff, { ...credentials, fetchResponse: () => stream(frame('kimi-k3.1-pro', { content: invalid }, 'stop')) }),
      /structured review|invalid structure/
    );
  }
});

test('does not publish a P3 finding', async () => {
  const finding = { path: 'widget.ts', line: 23, body: '[P3] Prefer another style.' };
  await assert.rejects(
    reviewDiff(diff, { ...credentials, fetchResponse: () => responseFor(finding) }),
    /supported priority/
  );
});

test('publisher sends native inline comments on the exact commit and skips stale and duplicate reviews', async () => {
  const workflow = parse(readFileSync(new URL('../workflows/kimi-pr-review.yml', import.meta.url), 'utf8'));
  const publisher = workflow.jobs.publish.steps[0].with.script;
  // Run the actual GitHub Script block with inert test credentials and a mocked Octokit client.
  const run = new Function('github', 'context', 'core', 'process', 'return (async () => {' + publisher + '})()');
  const head = 'a'.repeat(40), base = 'b'.repeat(40);
  const params = { owner: 'owner', repo: 'repo', pull_number: 17 };
  const context = { repo: { owner: params.owner, repo: params.repo }, payload: { pull_request: { number: params.pull_number } } };
  const pr = { state: 'open', draft: false, base: { ref: 'main', sha: base }, head: { sha: head } };
  const comments = [{ path: 'widget.ts', line: 23, side: 'RIGHT', body: '[P2] Failure on success' }];
  const calls = [];
  const invoke = (current, reviews, bodyComments = comments) => run({
    rest: { pulls: {
      get: async args => { assert.deepEqual(args, params); return { data: current }; },
      listReviews() {},
      createReview: async args => calls.push(args)
    } },
    paginate: { async *iterator() { yield { data: reviews }; } }
  }, context, { notice() {} }, { env: {
    REVIEW_HEAD: head, REVIEW_BASE: base, REVIEW_COMMENTS: JSON.stringify(bodyComments)
  } });
  for (const stale of [{ ...pr, state: 'closed' }, { ...pr, head: { sha: 'old' } }, { ...pr, base: { ...pr.base, sha: 'new' } }]) {
    await invoke(stale, []);
  }
  const marker = '<!-- kimi-pr-review-inline:' + head + ' -->';
  await invoke(pr, [{ user: { login: 'github-actions[bot]' }, body: marker }]);
  await invoke(pr, [], []);
  assert.equal(calls.length, 0);
  await invoke(pr, [{ user: { login: 'github-actions[bot]' }, body: '<!-- kimi-pr-review:' + head + ' -->\nEarlier summary' }]);
  assert.deepEqual(calls, [{ ...params, commit_id: head, event: 'COMMENT', body: marker, comments }]);
});


test('keeps eligible large source hunks ahead of generated assets and reports partial coverage', async () => {
  const asset = 'diff --git a/docs/diagram.svg b/docs/diagram.svg\n+' + 'a'.repeat(28 * 1024) + '\n';
  const header = 'diff --git a/source.ts b/source.ts\n--- a/source.ts\n+++ b/source.ts\n';
  const first = '@@ -1,0 +1 @@\n+' + 'b'.repeat(26 * 1024) + '\n';
  const second = '@@ -3,0 +4 @@\n+' + 'c'.repeat(25 * 1024) + '\n';
  const finding = { path: 'source.ts', line: 1, body: '[P2] The first hunk introduces a regression.' };
  const result = await reviewDiff(asset + header + first + second, {
    ...credentials,
    fetchResponse: async (_url, request) => {
      const prompt = JSON.parse(request.body).messages[1].content;
      assert.ok(prompt.includes(header + first));
      assert.doesNotMatch(prompt, /docs\/diagram\.svg|@@ -3,0 \+4 @@/);
      return responseFor(finding);
    }
  });
  assert.equal(reviewComments(result, credentials)[0].line, 1);
  assert.equal(result.coverage.partialFiles, 1);
  assert.equal(result.coverage.reviewedFiles, 0);
  assert.match(reviewBody(result, 'a'.repeat(40), credentials, 'b'.repeat(40)), /AGENTS\.md and review-skill at/);
});

test('keeps a verification gap visible without inventing a finding or a comment', async () => {
  const payload = JSON.stringify({ finding: null, verificationGap: 'The citation renderer has no supplied callers.' });
  const result = await reviewDiff(diff, { ...credentials, fetchResponse: () => stream(frame('kimi-k3.1-pro', { content: payload }, 'stop')) });
  assert.match(result.body, /Verification gap: The citation renderer has no supplied callers/);
  assert.deepEqual(reviewComments(result, credentials), []);
});
