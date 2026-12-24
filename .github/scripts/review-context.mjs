import { execFileSync } from 'node:child_process';
import path from 'node:path/posix';

// Names from the diff are lookup keys only. Never read a path from the runner's filesystem.
const source = file => /^(src|apps|tests|\.github\/scripts)\/[\w./-]+\.(?:[mc]?[jt]sx?|py|rs)$/.test(file)
  && !/(?:^|\/)(?:\.\.?|node_modules|vendor|dist|secrets?|credentials?)(?:[./]|$)/i.test(file);
const stem = file => path.basename(file).replace(/\.[^.]+$/, '');

function callers(files) {
  // Search only the trusted checkout for import hints. Read matches by their pinned head blob IDs below.
  const names = [...new Set(files.map(stem))].filter(name => name.length >= 4 && !['index', 'main'].includes(name));
  if (!names.length) return [];
  try {
    return execFileSync('git', ['grep', '-lzF', ...names.flatMap(n =>
      ["'", '"', ".js'", '.js"', ".mjs'", '.mjs"'].flatMap(end => ['-e', '/' + n + end])), 'HEAD', '--',
      'src', 'apps', 'tests', '.github/scripts'], { encoding: 'utf8', env: { PATH: process.env.PATH } })
      .split('\0').map(name => name.replace(/^HEAD:/, '')).filter(source);
  } catch (error) {
    if (error.status === 1) return [];
    throw new Error('Caller search failed.');
  }
}

export async function sourceContext(github, repo, base, head, diff, budget, findCallers = callers) {
  const stats = { head: 0, base: 0, dependency: 0, caller: 0, test: 0, omitted: 0, truncated: false };
  let text = '';
  const headers = diff.split(/(?=^diff --git )/m).map(file => file.split(/^@@ /m, 1)[0]);
  const changed = [...new Set(headers.flatMap(h => [...h.matchAll(/^(?:\+\+\+ b|--- a)\/([^\t\n\r]+)\t?$/gm)]
    .map(m => m[1]).filter(source)))];
  const secondary = file => /\b(dev|tests?|spec)\b/.test(file);
  changed.sort((a, b) => Number(secondary(a)) - Number(secondary(b)));
  if (!changed.length || budget <= 0) return { text, stats: { ...stats, omitted: changed.length } };
  const loadTree = async sha => {
    const { data } = await github.rest.git.getTree({ ...repo, tree_sha: sha, recursive: '1' });
    if (data.truncated) stats.truncated = true;
    return new Map(data.tree.filter(f => f.type === 'blob' && /^100(644|755)$/.test(f.mode) && source(f.path))
      .map(f => [f.path, f]));
  };
  const [prior, current] = await Promise.all([loadTree(base), loadTree(head)]);
  const seen = new Set(), imports = new Set();
  async function include(tree, file, kind) {
    const entry = tree.get(file);
    if (!entry || seen.has(entry.sha + ':' + file)) return;
    seen.add(entry.sha + ':' + file);
    if (entry.size > budget) { stats.omitted++; return; }
    const { data } = await github.rest.git.getBlob({ ...repo, file_sha: entry.sha });
    if (data.encoding !== 'base64') { stats.omitted++; return; }
    const body = Buffer.from(data.content, 'base64').toString('utf8');
    const section = '\n\nSOURCE ' + kind + ' ' + file + '\n' + body;
    const size = Buffer.byteLength(section);
    if (size > budget || body.includes('\0')) { stats.omitted++; return; }
    budget -= size;
    stats[kind]++;
    text += section;
    if (kind !== 'head') return;
    for (const m of body.matchAll(/(?:from\s*|import\s*\(?\s*|require\s*\(\s*)['"](\.[^'"\n]+)['"]/g)) {
      const target = path.join(path.dirname(file), m[1]).replace(/\.js$/, '');
      for (const ext of ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts']) {
        if (current.has(target + ext)) { imports.add(target + ext); break; }
      }
    }
  }
  for (const file of changed) {
    await include(current, file, 'head');
    await include(prior, file, 'base');
  }
  const names = new Set(changed.map(stem));
  const related = new Set(findCallers(changed));
  for (const file of current.keys()) {
    if (names.has(stem(file).replace(/\.(?:test|spec)$/, '')) && /\.(?:test|spec)\./.test(file)) related.add(file);
  }
  const tests = [...related].filter(secondary), consumers = [...related].filter(f => !secondary(f));
  const dependencies = [...imports];
  for (let i = 0; i < Math.max(tests.length, dependencies.length, consumers.length); i++) {
    await include(current, tests[i], 'test');
    await include(current, consumers[i], 'caller');
    await include(current, dependencies[i], 'dependency');
  }
  return { text, stats };
}
