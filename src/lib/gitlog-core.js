import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * git 履歴の収集（W-15）。gitlog.ts とテストが共有する中核。
 * `git log -z --no-renames --name-status` のストリームをパースし、
 * .cache/gitlog.json に HEAD キーで増分キャッシュする。
 */

const FORMAT = '%x1e%H%x1f%ct%x1f%an%x1f%s%x1f%(trailers:key=Co-authored-by,valueonly,separator=;)';

function git(cwd, args) {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf-8',
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr?.slice(0, 200) ?? ''}`);
  return r.stdout;
}

/** -z ストリームをコミット配列（新しい順）へ変換する */
export function parseGitLog(text) {
  const commits = [];
  for (const chunk of String(text).split('\x1e')) {
    if (!chunk.trim()) continue;
    const parts = chunk.split('\x1f');
    if (parts.length < 5) continue;
    const [hash, ct, author, subject] = parts;
    const rest = parts.slice(4).join('\x1f');
    const fields = rest.split('\0');
    const trailers = fields[0] ?? '';
    const coAuthors = trailers
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const changes = [];
    for (let i = 1; i + 1 < fields.length; i += 2) {
      const status = (fields[i] ?? '').replace(/^\n+/, '').trim();
      const file = fields[i + 1];
      if (!status || file === undefined) break;
      if (file) changes.push({ status, path: file });
    }
    commits.push({
      hash,
      time: Number(ct) || 0,
      author,
      subject,
      coAuthors,
      changes,
    });
  }
  return commits;
}

function isAncestor(cwd, anc, desc) {
  const r = spawnSync('git', ['merge-base', '--is-ancestor', anc, desc], { cwd, stdio: 'ignore' });
  return r.status === 0;
}

/**
 * 履歴を集める。戻り値: { head, commits, files }
 * files: パス → そのファイルの最終コミット { time, hash, subject }
 * 浅い clone は CI では例外、ローカルでは shallow: true を返して呼び出し側が警告する。
 */
export function collectHistory({ cwd, cacheFile, env = process.env }) {
  let head;
  try {
    head = git(cwd, ['rev-parse', 'HEAD']).trim();
  } catch {
    return { head: null, commits: [], files: {}, unavailable: true };
  }

  const shallow = git(cwd, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
  if (shallow) {
    if (env.CI) throw new Error('浅い clone では履歴を正しく集計できません（fetch-depth: 0 が必要です）');
    return { head, commits: [], files: {}, shallow: true };
  }

  let cache = null;
  if (cacheFile) {
    try {
      cache = JSON.parse(fs.readFileSync(cacheFile, 'utf-8'));
    } catch {
      cache = null;
    }
  }
  if (cache && cache.head === head && Array.isArray(cache.commits)) {
    return { head, commits: cache.commits, files: cache.files ?? {} };
  }

  let range = null;
  if (cache && cache.head && isAncestor(cwd, cache.head, head)) {
    range = `${cache.head}..HEAD`;
  }
  const args = ['-c', 'core.quotePath=false', 'log', '-z', '--no-renames', '--name-status', `--format=${FORMAT}`];
  if (range) args.push(range);
  args.push('--', 'content/');
  const fresh = parseGitLog(git(cwd, args));
  const commits = range && cache ? [...fresh, ...cache.commits] : fresh;

  // ファイルごとの最終コミット（新しい順に走査し、最初の出現を取る）
  const files = {};
  for (const c of commits) {
    for (const ch of c.changes) {
      if (!(ch.path in files)) files[ch.path] = { time: c.time, hash: c.hash, subject: c.subject };
    }
  }

  if (cacheFile) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify({ head, commits, files }));
    } catch {
      /* キャッシュは書けなくてもよい */
    }
  }
  return { head, commits, files };
}
