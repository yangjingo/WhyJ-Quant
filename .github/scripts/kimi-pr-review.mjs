import path from 'node:path';
import { decodeReview, formatReview as reviewBody, prepareReview } from './review-diff.mjs';
export { reviewBody };
export { eligiblePullRequest, reviewComments } from './review-diff.mjs';

export const route = 'dashscope/kimi-k3.1-pro';
const defaults = [{ id: route, aliases: ['kimi-k3.1-pro'], thinking: 'enabled' }];
const modes = {
  enabled: { thinking: { type: 'enabled' } },
  enable_thinking: { enable_thinking: true },
  reasoning_effort: { reasoning_effort: 'high' }
};
const identifier = value => typeof value === 'string' && /^[\w][\w.:/-]{0,159}$/.test(value);
const positive = n => Number.isSafeInteger(n) && n > 0;

function endpoint({ baseUrl, apiKey }, suffix) {
  if (!baseUrl || !apiKey) throw new Error('The Kimi review Secrets are missing.');
  if (!URL.canParse(baseUrl)) throw new Error('KIMI_REVIEW_BASE_URL is invalid.');
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('KIMI_REVIEW_BASE_URL must be an HTTPS base URL without credentials, query, or fragment.');
  }
  url.pathname = path.posix.join(url.pathname, suffix);
  return url;
}

async function request(options, suffix, payload) {
  const url = endpoint(options, suffix);
  const controller = AbortSignal.timeout(payload ? 12 * 60_000 : 20_000);
  const headers = { authorization: 'Bearer ' + options.apiKey, accept: payload ? 'text/event-stream' : 'application/json' };
  if (payload) headers['content-type'] = 'application/json';
  let response;
  try {
    response = await (options.fetchResponse ?? fetch)(url, {
      method: payload ? 'POST' : 'GET', redirect: 'error', signal: controller, headers,
      body: payload && JSON.stringify(payload)
    });
  } catch {
    throw new Error(controller.aborted ? 'Gateway request deadline exceeded.' : 'Gateway network failure.');
  }
  if (!response.ok) {
    const kind = [401, 403].includes(response.status) ? 'authentication or access' :
      response.status === 429 ? 'rate limit' : 'request';
    throw new Error('Gateway ' + suffix + ' ' + kind + ' failed with HTTP ' + response.status + '.');
  }
  return response;
}

export async function discoverModels(options) {
  const response = await request(options, 'models');
  const listing = await response.json().catch(() => null);
  if (!Array.isArray(listing?.data)) throw new Error('Invalid gateway model catalog.');
  // Do not forward arbitrary catalog fields, upstream errors, URLs or credentials to logs.
  return listing.data.filter(m => identifier(m?.id) && !m.id.includes(options.apiKey)).map(m => ({
    id: m.id,
    context: [m.context_length, m.context_window].find(positive),
    output: [m.max_output_tokens, m.max_completion_tokens].find(positive)
  }));
}

export function selectModel(catalog, config, requested) {
  let profiles;
  try { profiles = config ? JSON.parse(config) : defaults; }
  catch { throw new Error('Invalid KIMI_REVIEW_MODELS JSON.'); }
  const owners = new Set();
  if (!Array.isArray(profiles) || !profiles.length) throw new Error('Missing model profiles.');
  for (const p of profiles) {
    if (!identifier(p?.id) || !Array.isArray(p.aliases ?? []) || !Object.hasOwn(modes, p.thinking)
      || (p.context !== undefined && !positive(p.context))) throw new Error('Invalid review model profile.');
    for (const id of [p.id, ...(p.aliases ?? [])]) {
      if (!identifier(id) || owners.has(id)) throw new Error('Invalid or ambiguous model alias.');
      owners.add(id);
    }
  }
  const profile = profiles.find(p => p.id === (requested || profiles[0].id));
  if (!profile) throw new Error('Requested model is not approved.');
  const accepted = [profile.id, ...(profile.aliases ?? [])];
  const advertised = catalog.find(m => m.id === profile.id) ?? catalog.find(m => accepted.includes(m.id));
  if (!advertised) throw new Error('Approved model missing from gateway catalog. Run discovery.');
  return { id: profile.id, accepted, thinking: profile.thinking, output: advertised.output,
    context: Math.min(profile.context ?? Infinity, advertised.context ?? Infinity) };
}

async function readCompletion(response, profile, credentials) {
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('Gateway did not return a streaming response.');
  }
  let content = '', pending = '', model, finish, usage = {};
  function parseLine(line) {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const frame = JSON.parse(data);
    if (frame.error) throw new Error();
    if (frame.model != null) {
      if (!profile.accepted.includes(frame.model) || (model && model !== frame.model)) {
        const safe = identifier(frame.model) && !frame.model.includes(credentials.apiKey);
        throw new TypeError('Gateway returned an unexpected model. Received ' + (safe ? frame.model : '[redacted]'));
      }
      model = frame.model;
    }
    const choice = frame.choices?.[0];
    // Never collect reasoning_content or raw provider metadata.
    if (choice?.delta?.content != null) {
      if (typeof choice.delta.content !== 'string' || finish) throw new Error();
      content += choice.delta.content;
    }
    if (choice?.finish_reason) {
      if (finish && finish !== choice.finish_reason) throw new Error();
      finish = choice.finish_reason;
    }
    for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'cost']) {
      if (Number.isFinite(frame.usage?.[key]) && frame.usage[key] >= 0) usage[key] = frame.usage[key];
    }
  }
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) parseLine(line);
    }
    parseLine(pending);
  } catch (error) {
    if (error.message?.startsWith('Gateway returned an unexpected model.')) throw error;
    if (['TimeoutError', 'AbortError'].includes(error.name)) throw new Error('Review exceeded the request deadline.');
    throw new Error('Invalid gateway stream.');
  }
  if (!model || finish !== 'stop' || !content.trim()) {
    throw new Error('Gateway did not return a complete review' + (finish === 'length' ? ' (truncated)' : '') + '.');
  }
  return { content, model, usage };
}

export async function reviewDiff(diff, options) {
  const started = Date.now();
  const profile = options.profile ?? selectModel(await discoverModels(options), options.config, options.requested);
  const prepared = prepareReview(diff, { ...options, context: profile.context });
  if (prepared.coverage.kind === 'skipped') return { coverage: prepared.coverage };
  const extra = await options.contextFor?.(prepared.diff, prepared.remaining);
  const response = await request(options, 'chat/completions', {
    model: profile.id, stream: true, ...modes[profile.thinking],
    messages: [
      { role: 'system', content: prepared.instructions },
      { role: 'user', content: prepared.input + (extra?.text ?? '') }
    ]
  });
  const { content, model, usage } = await readCompletion(response, profile, options);
  return { ...decodeReview(content, prepared.diff), profile, model, usage, durationMs: Date.now() - started,
    coverage: prepared.coverage, context: extra?.stats };
}
