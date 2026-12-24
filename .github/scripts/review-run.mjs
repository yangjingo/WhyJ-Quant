import { discoverModels, eligiblePullRequest, reviewBody, reviewComments, reviewDiff, selectModel } from './kimi-pr-review.mjs';
import { sourceContext } from './review-context.mjs';

export async function runReview(github, context, env) {
  const event = context.payload.pull_request;
  const options = { baseUrl: env.KIMI_REVIEW_BASE_URL, apiKey: env.KIMI_REVIEW_API_KEY };
  if (!event && env.DISCOVER === 'true') {
    const catalog = await discoverModels(options);
    return { summary: ['### Available review models', ...catalog.map(m =>
      '- ' + m.id + ' (context ' + (m.context ?? 'unknown') + ', output ' + (m.output ?? 'unknown') + ')')].join('\n') };
  }
  const number = event?.number ?? Number(env.MANUAL_PR_NUMBER);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Use a valid PR number.');
  const params = { ...context.repo, pull_number: number };
  const get = async () => (await github.rest.pulls.get(params)).data;
  const pr = await get();
  const baseRepo = context.repo.owner + '/' + context.repo.repo;
  if (!eligiblePullRequest(pr, { baseRepo, head: event?.head.sha, automatic: Boolean(event) })
    || pr.head.repo?.full_name !== baseRepo || (event && event.base.sha !== pr.base.sha)) {
    return { summary: 'Skipped out-of-scope or obsolete revision.' };
  }
  const base = pr.base.sha;
  let head = pr.head.sha, diff;
  if (!event && env.REPLAY_SHA) {
    head = env.REPLAY_SHA;
    if (!/^[0-9a-f]{40}$/.test(head)) throw new Error('Replay requires a full PR commit SHA.');
    const commits = await github.paginate(github.rest.pulls.listCommits, { ...params, per_page: 100 });
    if (!commits.some(c => c.sha === head)) throw new Error('Replay SHA does not belong to this PR.');
    ({ data: diff } = await github.rest.repos.compareCommitsWithBasehead({
      ...context.repo, basehead: base + '...' + head, mediaType: { format: 'diff' }
    }));
  } else {
    ({ data: diff } = await github.rest.pulls.get({ ...params, mediaType: { format: 'diff' } }));
  }
  const current = await get();
  if (current.head.sha !== pr.head.sha || current.base.sha !== base) return { summary: 'Skipped stale diff.' };
  // GitHub uses a three-dot diff. A historical head may predate changes now on the PR base.
  const { data: comparison } = await github.rest.repos.compareCommitsWithBasehead({
    ...context.repo, basehead: base + '...' + head, per_page: 1
  });
  const ancestor = comparison.merge_base_commit?.sha;
  if (!/^[0-9a-f]{40}$/.test(ancestor)) throw new Error('Cannot identify the reviewed merge base.');
  const profile = selectModel(await discoverModels(options), env.KIMI_REVIEW_MODELS, !event && env.MODEL_ID);
  const result = await reviewDiff(diff, {
    ...options, profile, title: pr.title ?? '', description: pr.body ?? '',
    contextFor: (text, bytes) => sourceContext(github, context.repo, ancestor, head, text, bytes)
  });
  let summary = reviewBody(result, head, options, event?.base.sha ?? context.sha) + '\n\nBase: ' + base + ' · Diff ancestor: ' + ancestor;
  if (result.coverage.kind === 'skipped') return { summary };
  const comments = reviewComments(result, options);
  if (event) return { summary, head, base, comments };

  // Compare only a matching hosted receipt. Human triage decides true and false positives.
  const receipts = await github.paginate(github.rest.issues.listComments, { ...context.repo, issue_number: number, per_page: 100 });
  const codex = receipts.find(c => c.user.login === 'chatgpt-codex-connector[bot]' &&
    c.body?.startsWith('<!-- codex-pull-request-review-summary -->'));
  const state = codex?.body.match(/<!-- codex-review-state:v1 (.+?) -->/)?.[1];
  let review;
  try { review = state && JSON.parse(state).code_review; } catch { /* Unmatched receipts cannot be scored. */ }
  if (review?.commit_sha !== head || review.status !== 'completed') {
    summary += '\n\nCodex comparison unscored. No completed receipt at this SHA.';
  } else {
    const inline = await github.paginate(github.rest.pulls.listReviewComments, { ...params, per_page: 100 });
    const matched = inline.filter(c => c.user.login === 'chatgpt-codex-connector[bot]' && c.original_commit_id === head);
    summary += '\n\nCodex at the same SHA: ' + matched.length + ' inline comments. Reviewer: '
      + result.findings.length + ' findings. Unscored until independent labels are recorded.';
    for (const c of matched) summary += '\n- [Codex comment ' + c.id + '](https://github.com/' + baseRepo
      + '/pull/' + number + '#discussion_r' + c.id + ')';
  }
  return { summary };
}
