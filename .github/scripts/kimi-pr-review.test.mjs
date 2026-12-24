import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { discoverModels, selectModel, eligiblePullRequest, reviewBody, reviewComments, reviewDiff, route } from './kimi-pr-review.mjs';

import { sourceContext } from './review-context.mjs';
import { runReview } from './review-run.mjs';
const profile = selectModel([{ id: route }]);
const credentials = { profile, diffBudget: 48 * 1024, baseUrl: 'https://gateway.example/v1', apiKey: 'fixture-key' };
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
const emptyFinding = JSON.stringify({ findings: [] });
const issue = (line, title = 'Failure on success') => ({
  path: 'widget.ts', line, title, priority: 'P2', trigger: 'When ready', impact: 'Work is lost',
  evidence: 'The added line returns early', fix: 'Keep calculating'
});
const responseFor = finding => stream(frame('kimi-k3.1-pro', { content: JSON.stringify({ findings: [finding] }) }, 'stop'));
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
      assert.deepEqual(body.thinking, { type: 'enabled' });
      assert.ok(!('stop' in body || 'max_tokens' in body || 'max_completion_tokens' in body));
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
        frame('kimi-k3.1-pro', { content: emptyFinding }, 'stop'),
        '[DONE]'
      );
    }
  });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(reviewComments(result, credentials), []);
  assert.equal(result.model, 'kimi-k3.1-pro');
  assert.match(reviewBody(result, 'a'.repeat(40), credentials), /Coverage: full diff/);
  assert.ok(!reviewBody({ ...result, gap: 'fixture-key @user' }, 'a'.repeat(40), credentials).includes('@user'));
  assert.ok(!reviewBody({ ...result, gap: 'fixture-key' }, 'a'.repeat(40), credentials).includes('fixture-key'));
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
    assert.match(summary, /Coverage: skipped.*context budget/);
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
  const finding = issue(23, 'finish(false) reports failure on success. fixture-key @user');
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
    const finding = { ...issue(line), path };
    const result = await reviewDiff(diff + '\n' + omitted, { ...credentials, fetchResponse: () => responseFor(finding) });
    assert.deepEqual(reviewComments(result, credentials), []);
    assert.match(reviewBody(result, 'head', credentials), /outside the reviewed added lines/);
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
  const finding = { ...issue(23), priority: 'P3' };
  await assert.rejects(
    reviewDiff(diff, { ...credentials, fetchResponse: () => responseFor(finding) }),
    /supported priority/
  );
});

test('publisher sends native inline comments on the exact commit and skips stale and duplicate reviews', async () => {
  const workflow = parse(readFileSync(new URL('../workflows/kimi-pr-review.yml', import.meta.url), 'utf8'));
  const publisher = workflow.jobs.publish.steps.at(-1).with.script;
  // Run the actual GitHub Script block with inert test credentials and a mocked Octokit client.
  const run = new Function('github', 'context', 'core', 'process', 'require', 'return (async () => {' + publisher + '})()');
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
    REVIEW_HEAD: head, REVIEW_BASE: base, RUNNER_TEMP: "/tmp"
  } }, () => ({ readFileSync: () => JSON.stringify(bodyComments) }));
  for (const stale of [{ ...pr, state: 'closed' }, { ...pr, head: { sha: 'old' } }, { ...pr, base: { ...pr.base, sha: 'new' } }]) {
    await invoke(stale, []);
  }
  const marker = '<!-- kimi-pr-review-inline:' + head + ' -->';
  await invoke(pr, [{ user: { login: 'github-actions[bot]' }, body: marker }]);
  await invoke(pr, [], []);
  assert.equal(calls.length, 0);
  await invoke(pr, [{ user: { login: 'github-actions[bot]' }, body: '<!-- kimi-pr-review:' + head + ' -->\nEarlier summary' }]);
  assert.deepEqual(calls, [{ ...params, commit_id: head, event: 'COMMENT', body: '<!-- ci07:' + base + ':' + head + ':0 -->', comments }]);
  const first = calls[0].body;
  await invoke(pr, [{ user: { login: 'github-actions[bot]' }, body: first }], Array(21).fill(comments[0]));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].comments.length, 1);
  assert.match(calls[1].body, /:20 -->/);
});


test('keeps eligible large source hunks ahead of generated assets and reports partial coverage', async () => {
  const asset = 'diff --git a/docs/diagram.svg b/docs/diagram.svg\n+' + 'a'.repeat(28 * 1024) + '\n';
  const header = 'diff --git a/source.ts b/source.ts\n--- a/source.ts\n+++ b/source.ts\n';
  const first = '@@ -1,0 +1 @@\n+' + 'b'.repeat(26 * 1024) + '\n';
  const second = '@@ -3,0 +4 @@\n+' + 'c'.repeat(25 * 1024) + '\n';
  const finding = { ...issue(1), path: 'source.ts' };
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
  const payload = JSON.stringify({ findings: [], verificationGap: 'The citation renderer has no supplied callers.' });
  const result = await reviewDiff(diff, { ...credentials, fetchResponse: () => stream(frame('kimi-k3.1-pro', { content: payload }, 'stop')) });
  assert.match(reviewBody(result, 'head', credentials), /Verification gap: The citation renderer has no supplied callers/);
  assert.deepEqual(reviewComments(result, credentials), []);
});

test('gateway discovery filters untrusted metadata and supports another approved route', async () => {
  const available = await discoverModels({ ...credentials, fetchResponse: async (url, req) => {
    assert.equal(url.href, 'https://gateway.example/v1/models');
    assert.equal(req.method, 'GET');
    assert.equal(req.redirect, 'error');
    return Response.json({ data: [
      { id: route }, { id: 'example/reasoner', context_length: 1000000, max_output_tokens: 64000, token: 'fixture-key' },
      { id: 'fixture-key' }, { id: '@everyone' }
    ] });
  } });
  assert.equal(available.length, 2);
  assert.doesNotMatch(JSON.stringify(available), /fixture-key/);
  const config = JSON.stringify([{ id: route, thinking: 'enabled' },
    { id: 'example/reasoner', aliases: ['reasoner'], thinking: 'reasoning_effort' }]);
  const selected = selectModel(available, config, 'example/reasoner');
  assert.equal(selected.context, 1000000);
  assert.equal(selected.output, 64000);
  assert.throws(() => selectModel(available, config, 'untrusted'), /not approved/);
  assert.throws(() => selectModel([], config), /missing/);
  assert.throws(() => selectModel(available, config.replace('["reasoner"]', JSON.stringify([route]))), /ambiguous/);
  const result = await reviewDiff(diff + '\n+' + 'a'.repeat(300000), {
    ...credentials, diffBudget: undefined, profile: selected,
    fetchResponse: async (_, request) => {
      const body = JSON.parse(request.body);
      assert.equal(body.model, selected.id);
      assert.equal(body.reasoning_effort, 'high');
      assert.ok(body.messages[1].content.length > 300000);
      assert.ok(!('max_tokens' in body));
      return stream(frame('reasoner', { content: emptyFinding }, 'stop'));
    }
  });
  assert.equal(result.model, 'reasoner');
  assert.equal(result.coverage.kind, 'full');
});

test('reports safe model diagnostics, rejects midstream changes and classifies request failures', async () => {
  const failed = response => reviewDiff(diff, { ...credentials, fetchResponse: async () => response });
  await assert.rejects(failed(stream(frame(route, {}, null), frame('kimi-k3.1-pro', { content: emptyFinding }, 'stop'))), /unexpected model/);
  await assert.rejects(failed(stream(frame('fixture-key', {}, null))), /redacted/);
  await assert.rejects(failed(stream(frame('other-model', {}, null))), /Received other-model/);
  await assert.rejects(failed(stream('not json')), /Invalid gateway stream/);
  for (const status of [401, 403, 429, 503]) {
    await assert.rejects(failed(new Response('do not log', { status })), new RegExp('HTTP ' + status));
  }
  await assert.rejects(discoverModels({ ...credentials, fetchResponse: () => { throw Error('secret'); } }), /network failure/);
  await assert.rejects(discoverModels({ ...credentials, fetchResponse: () => Response.json({}) }), /catalog/);
});

test('renders every distinct finding in safe Markdown and splits oversized delivery without clipping evidence', async () => {
  const high = { ...issue(9, 'Guard bypass'), priority: 'P0',
    trigger: '@user ![image](https://example.org)', fix: 'fixture-key ' + '中'.repeat(400000) + ' FINAL' };
  const content = JSON.stringify({ findings: [issue(23), high, high, issue(8, 'unanchored')] });
  const result = await reviewDiff(diff, { ...credentials, fetchResponse: () => stream(
    frame(route, { reasoning_content: 'private thoughts' }, null),
    frame(route, { content }, 'stop'), JSON.stringify({ usage: { completion_tokens: 160000, extra: 'private' } })) });
  const comments = reviewComments(result, credentials);
  const output = comments.map(c => c.body).join(' ');
  assert.equal(result.findings.length, 3);
  assert.equal(result.usage.completion_tokens, 160000);
  assert.ok(comments.length > 10 && comments.every(c => c.body.length < 60000));
  assert.match(output, /\*\*\[P0\] Guard bypass\*\*/);
  assert.match(output, /FINAL/);
  assert.match(output, /Suggested fix/);
  assert.doesNotMatch(output, /fixture-key|@user|private thoughts|unanchored|!\[image\]/);
  assert.equal(comments.at(-1).line, 23);
  assert.match(reviewBody(result, 'head', credentials), /summary only/);
});

test('loads pinned files, previous behavior, callers, tests and imports without following symlinks', async () => {
  const files = {
    'src/widget.ts': "import { dep } from './dep.js';",
    'src/dep.ts': 'dependency', 'src/widget.test.ts': 'test evidence', 'src/caller.ts': 'caller evidence',
    'src/unsafe.ts': 'excluded symlink', 'src/secrets.ts': 'excluded secret'
  };
  const git = {
    getTree: async ({ tree_sha }) => ({ data: { tree: Object.keys(files).map(path => ({
      path, mode: path.includes('unsafe') ? '120000' : '100644', type: 'blob', sha: tree_sha + path
    })) } }),
    getBlob: async ({ file_sha }) => ({ data: { encoding: 'base64',
      content: Buffer.from(file_sha.startsWith('base') ? 'old behavior' : files[file_sha.slice(4)]).toString('base64') } })
  };
  const collect = bytes => sourceContext({ rest: { git } }, {}, 'base', 'head', diff.replaceAll('widget.ts', 'src/widget.ts'),
    bytes, () => ['src/caller.ts', 'src/unsafe.ts', 'src/secrets.ts']);
  const result = await collect(10000);
  for (const text of ['old behavior', 'import', 'caller evidence', 'test evidence', 'dependency']) assert.ok(result.text.includes(text));
  assert.doesNotMatch(result.text, /excluded/);
  assert.equal((await collect(5)).stats.omitted, 4);
});

test('manual discovery is summary-only and stale automatic and foreign revisions cannot call the gateway', async t => {
  const repo = { owner: 'owner', repo: 'repo' };
  const current = { number: 3, state: 'open', head: { sha: 'new', repo: { full_name: 'owner/repo' } },
    base: { ref: 'main', sha: 'base' } };
  const env = { KIMI_REVIEW_API_KEY: 'fixture-key', KIMI_REVIEW_BASE_URL: 'https://gateway.example/v1', DISCOVER: 'true' };
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ id: route }] }));
  const output = await runReview({}, { payload: {}, repo }, env);
  assert.deepEqual(Object.keys(output), ['summary']);
  assert.match(output.summary, /kimi-k3/);
  const github = { rest: { pulls: { get: async () => ({ data: current }) } } };
  const context = { repo, payload: { pull_request: { ...current, head: { sha: 'old' } } } };
  assert.match((await runReview(github, context, env)).summary, /Skipped/);
  assert.equal(mock.mock.callCount(), 1);
});

test('manual replay requires a PR commit and compares only Codex receipts at that exact SHA', async t => {
  const repo = { owner: 'owner', repo: 'repo' }, sha = 'a'.repeat(40);
  const env = { KIMI_REVIEW_API_KEY: 'fixture', KIMI_REVIEW_BASE_URL: 'https://gateway.example/v1',
    MANUAL_PR_NUMBER: '7', REPLAY_SHA: sha };
  const pr = { state: 'closed', head: { sha: 'latest', repo: { full_name: 'owner/repo' } }, base: { sha: 'base', ref: 'main' } };
  const user = { login: 'chatgpt-codex-connector[bot]' };
  let receipt = 'other';
  const github = {
    rest: { pulls: { get: async () => ({ data: pr }), listCommits: 'commits', listReviewComments: 'inline' },
      issues: { listComments: 'summary' },
      repos: { compareCommitsWithBasehead: async args => { assert.equal(args.basehead, 'base...' + sha);
        return { data: args.mediaType ? diff : { merge_base_commit: { sha: 'b'.repeat(40) } } }; } } },
    paginate: async call => {
      if (call === 'commits') return [{ sha }];
      if (call === 'inline') return [{ user, id: 42, original_commit_id: sha }, { user, id: 7, original_commit_id: 'other' }];
      return [{ user, body: '<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ' +
        JSON.stringify({ code_review: { commit_sha: receipt, status: 'completed' } }) + ' -->' }];
    }
  };
  const context = { repo, payload: {}, sha: 'trusted' };
  t.mock.method(globalThis, 'fetch', async (_, req) => req.method === 'GET'
    ? Response.json({ data: [{ id: route }] }) : stream(frame(route, { content: emptyFinding }, 'stop')));
  await assert.rejects(runReview(github, context, { ...env, REPLAY_SHA: 'b'.repeat(40) }), /does not belong/);
  assert.match((await runReview(github, context, env)).summary, /No completed receipt/);
  receipt = sha;
  const result = await runReview(github, context, env);
  assert.deepEqual(Object.keys(result), ['summary']);
  assert.match(result.summary, /Diff ancestor: b{40}/);
  assert.match(result.summary, /discussion_r42/);
  assert.doesNotMatch(result.summary, /discussion_r7/);
});

test('automatic review exercises the real orchestration, discovery, redaction and pinned artifacts', async t => {
  const repo = { owner: 'owner', repo: 'repo' };
  const pr = { number: 9, state: 'open', head: { sha: 'a'.repeat(40), repo: { full_name: 'owner/repo' } },
    base: { sha: 'b'.repeat(40), ref: 'main' } };
  const context = { repo, payload: { pull_request: pr } };
  const env = { KIMI_REVIEW_API_KEY: 'fixture-key', KIMI_REVIEW_BASE_URL: 'https://gateway.example/v1',
    MODEL_ID: 'untrusted', REPLAY_SHA: 'untrusted', DISCOVER: 'true' };
  const github = { rest: {
    pulls: { get: async args => ({ data: args.mediaType ? diff : pr }) },
    repos: { compareCommitsWithBasehead: async () => ({ data: { merge_base_commit: { sha: 'c'.repeat(40) } } }) }
  } };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, req) => {
    calls.push(url.pathname);
    if (req.method === 'GET') return Response.json({ data: [{ id: route }] });
    assert.equal(JSON.parse(req.body).model, route);
    return stream(frame(route, { content: JSON.stringify({ findings: [issue(9), issue(23, 'fixture-key')] }) }, 'stop'));
  });
  const output = await runReview(github, context, env);
  assert.deepEqual(calls, ['/v1/models', '/v1/chat/completions']);
  assert.equal(output.head, pr.head.sha);
  assert.equal(output.base, pr.base.sha);
  assert.equal(output.comments.length, 2);
  assert.doesNotMatch(JSON.stringify(output), /fixture-key/);

  const wf = parse(readFileSync(new URL('../workflows/kimi-pr-review.yml', import.meta.url), 'utf8'));
  assert.deepEqual(wf.permissions, {});
  assert.ok(Object.values(wf.jobs.review.permissions).every(v => v === 'read'));
  assert.equal(wf.jobs.review.steps[0].with['persist-credentials'], false);
  assert.match(wf.jobs.review.steps[0].with.ref, /base\.sha/);
  assert.deepEqual(wf.jobs.publish.permissions, { 'pull-requests': 'write' });
  assert.doesNotMatch(JSON.stringify(wf.jobs.publish), /secrets\.|checkout@/);
  assert.equal(wf.jobs.publish.steps[0].with.name, wf.jobs.review.steps.at(-1).with.name);
  const script = wf.jobs.review.steps.find(s => s.id === 'review').with.script;
  const run = new Function('require', 'context', 'github', 'core', 'process', 'return (async () => {' +
    script.replace('await import(entry)', '({runReview: async () => process.fixture})') + '})()');
  const stored = new Map();
  const fs = { existsSync: () => true, mkdirSync() {}, writeFileSync: (name, content) => stored.set(name, content) };
  const outputs = {};
  const summary = { addRaw: text => ({ write: () => assert.match(text, /artifact/) }) };
  const fixture = { ...output, summary: '中'.repeat(400000) };
  await run(() => fs, context, github, { summary, setOutput: (k, v) => { outputs[k] = v; } },
    { env: { GITHUB_WORKSPACE: '/base', RUNNER_TEMP: '/temp' }, fixture });
  assert.equal(stored.get('/temp/review-evidence/summary.md'), fixture.summary);
  assert.deepEqual(JSON.parse(stored.get('/temp/review-evidence/comments.json')), output.comments);
  assert.deepEqual(outputs, { head: output.head, base: output.base, artifact: 'true' });
});
