import path from 'node:path';
import { decodeReview, formatReview, maxReviewChars, prepareReview } from './review-diff.mjs';

export { eligiblePullRequest, reviewComments } from './review-diff.mjs';

export const route = 'dashscope/kimi-k3.1-pro';
const model = 'kimi-k3.1-pro';
const deadlineMs = 60_000;

function completionUrl(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('KIMI_REVIEW_BASE_URL is invalid.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('KIMI_REVIEW_BASE_URL must be an HTTPS base URL without credentials, query, or fragment.');
  }
  url.pathname = path.posix.join(url.pathname, 'chat/completions');
  return url;
}

export async function reviewDiff(diff, { baseUrl, apiKey, title, description, fetchResponse = fetch }) {
  const { diff: text, coverage, instructions, input } = prepareReview(diff, { title, description });
  if (coverage.kind === 'skipped') return { coverage };
  if (!baseUrl || !apiKey) throw new Error('The Kimi review Secrets are missing.');

  const url = completionUrl(baseUrl);
  const started = Date.now();
  let response;
  try {
    response = await fetchResponse(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(deadlineMs),
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({
        model: route,
        stream: true,
        max_tokens: 768,
        thinking: { type: 'disabled' },
        stop: ['\nEND_KIMI_REVIEW'],
        messages: [
          { role: 'system', content: instructions + '\nEnd with END_KIMI_REVIEW on its own line.' },
          { role: 'user', content: input }
        ]
      })
    });
  } catch {
    throw new Error('Kimi request timed out or could not reach the gateway.');
  }
  if (!response.ok) throw new Error('Kimi gateway returned HTTP ' + response.status + '.');
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('Kimi gateway did not return a streaming response.');
  }

  let result = '';
  let returnedModel;
  let finish;
  let pending = '';
  const decoder = new TextDecoder();
  try {
    for await (const chunk of response.body) {
      pending += decoder.decode(chunk, { stream: true });
      if (pending.length > 128 * 1024) throw new Error('frame exceeds the limit');
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        const frame = JSON.parse(data);
        if (frame.error) throw new Error('provider stream error');
        if (frame.model && frame.model !== model) throw new Error('unexpected model');
        returnedModel = frame.model ?? returnedModel;
        const choice = frame.choices?.[0];
        result += choice?.delta?.content ?? '';
        finish = choice?.finish_reason ?? finish;
        if (result.length > maxReviewChars) throw new Error('review exceeds the limit');
      }
    }
  } catch (error) {
    if (error.message === 'unexpected model') throw new Error('Kimi gateway returned an unexpected model.');
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('Kimi review exceeded the request deadline.');
    throw new Error('Kimi gateway returned an invalid stream or the stream exceeded its bounds.');
  }
  const body = result.trim().replace(/\nEND_KIMI_REVIEW$/, '').trim();
  if (returnedModel !== model || finish !== 'stop' || !body) {
    throw new Error('Kimi did not return a complete review from the expected model.');
  }
  return { ...decodeReview(body, text), model: returnedModel, durationMs: Date.now() - started, coverage };
}

export function reviewBody(result, head, credentials, guidanceRevision) {
  return formatReview(result, head, credentials, guidanceRevision, { label: 'Kimi 3.1', route });
}
