import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * git 履歴の収集（W-15）。gitlog.ts とテストが共有する中核。
 * `git log -z --no-renames --name-status` のストリームをパースし、
 * .cache/gitlog.json に HEAD キーで増分キャッシュする。
 *
 * 保持の上限（N-3）:
 * - files（パスごとの最終コミット）は全履歴分を持つ（ページの最終更新日に必要）。
 * - commits（最近の更新の一覧用）は直近 RECENT_LIMIT 件を基本とし、
 *   古い側から数えた RECENT_ALIGN 件単位の境界に切りそろえる。新しいコミットが
 *   増えても境界が動かないため、最近の更新の古いページは描画し直しにならない（N-2）。
 */

export const RECENT_LIMIT = 1000;
export const RECENT_ALIGN = 50;

/** 全コミット数 count のとき保持する件数（古い側の境界を RECENT_ALIGN 単位にそろえる） */
export function recentWindowSize(count) {
  if (count <= RECENT_LIMIT) return count;
  const start = Math.floor((count - RECENT_LIMIT) / RECENT_ALIGN) * RECENT_ALIGN;
  return count - start;
}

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

/** content パスから collection と slug を取る（無ければ null） */
export function slugFromContentPath(p) {
  const m = String(p).replace(/\\/g, '/').match(/(?:^|\/)content\/([^/]+)\/([^/]+)\.md$/);
  return m ? { collection: m[1], slug: m[2] } : null;
}

function filesFromCommits(commits, base = {}) {
  // commits（新しい順）が優先。base は古い履歴分で、欠けたパスだけを補う
  const files = {};
  for (const c of commits) {
    for (const ch of c.changes) {
      if (!(ch.path in files)) files[ch.path] = { time: c.time, hash: c.hash, subject: c.subject };
    }
  }
  for (const [k, v] of Object.entries(base)) {
    if (!(k in files)) files[k] = v;
  }
  return files;
}

/**
 * 履歴を集める。戻り値: { head, count, commits, files }
 * - count: 対象範囲の全コミット数。
 * - commits: 新しい順。保持窓（recentWindowSize(count) 件）だけを返す。
 * - files: パス → そのファイルの最終コミット { time, hash, subject }（全履歴分）。
 * 浅い clone は CI では例外、ローカルでは shallow: true を返して呼び出し側が警告する。
 * cwd はリポジトリ内の任意のディレクトリ。contentDir はコンテンツの置き場所
 * （既定はリポジトリ直下の content/）。
 */
export function collectHistory({ cwd, contentDir, cacheFile, env = process.env }) {
  // リポジトリの root は、contentDir があればそこから（計測フィクスチャなど
  // 別リポジトリの content を指す場合がある）、無ければ cwd から解決する
  let top;
  try {
    top = git(contentDir ? path.resolve(cwd, contentDir) : cwd, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    try {
      top = git(cwd, ['rev-parse', '--show-toplevel']).trim();
    } catch {
      return { head: null, count: 0, commits: [], files: {}, unavailable: true };
    }
  }
  const content = contentDir ? path.resolve(cwd, contentDir) : path.join(top, 'content');
  const rel = path.relative(top, content).split(path.sep).join('/');
  // content が解決したリポジトリの外にある場合は履歴なしとして扱う
  // （cwd 側のリポジトリへ相対パスで問い合わせると pathspec エラーになる）
  if (rel.startsWith('..')) {
    return { head: null, count: 0, commits: [], files: {}, unavailable: true };
  }
  const pathspec = rel ? `${rel}/` : 'content/';

  let head;
  try {
    head = git(top, ['rev-parse', 'HEAD']).trim();
  } catch {
    return { head: null, count: 0, commits: [], files: {}, unavailable: true };
  }

  const shallow = git(top, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
  if (shallow) {
    if (env.CI) throw new Error('浅い clone では履歴を正しく集計できません（fetch-depth: 0 が必要です）');
    return { head, count: 0, commits: [], files: {}, shallow: true };
  }

  let cache = null;
  if (cacheFile) {
    try {
      cache = JSON.parse(fs.readFileSync(cacheFile, 'utf-8'));
      if (cache.version !== 2) cache = null;
    } catch {
      cache = null;
    }
  }
  if (cache && cache.head === head && Array.isArray(cache.commits)) {
    return { head, count: cache.count ?? cache.commits.length, commits: cache.commits, files: cache.files ?? {} };
  }

  const logArgs = (range) => {
    const args = ['-c', 'core.quotePath=false', 'log', '-z', '--no-renames', '--name-status', `--format=${FORMAT}`];
    if (range) args.push(range);
    args.push('--', pathspec);
    return args;
  };

  let count;
  let commits;
  let files;
  if (cache && cache.head && isAncestor(top, cache.head, head)) {
    const fresh = parseGitLog(git(top, logArgs(`${cache.head}..HEAD`)));
    count = (cache.count ?? cache.commits.length) + fresh.length;
    files = filesFromCommits(fresh, cache.files ?? {});
    commits = [...fresh, ...cache.commits].slice(0, recentWindowSize(count));
  } else {
    const all = parseGitLog(git(top, logArgs(null)));
    count = all.length;
    files = filesFromCommits(all);
    commits = all.slice(0, recentWindowSize(count));
  }

  if (cacheFile) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify({ version: 2, head, count, commits, files }));
    } catch {
      /* キャッシュは書けなくてもよい */
    }
  }
  return { head, count, commits, files };
}

function parseRedirectEntries(text) {
  const map = new Map();
  for (const line of String(text).split('\n')) {
    const m = /^([a-z0-9]+(?:-[a-z0-9]+)*):\s*(\S+)/.exec(line);
    if (m) map.set(m[1], m[2]);
  }
  return map;
}

/**
 * 転送表（data/redirects.yaml）の項目ごとの作成日時（M-8）。
 * 毎ビルド git blame するとコストが履歴の長さに比例して増えるため、
 * 転送表を触ったコミットだけを git log で集め、各版の内容と現在の表を
 * 突き合わせて、項目が現れた（または転送先が変わった）コミットの日時を
 * その項目の日時とする。結果は cacheFile にキャッシュする。
 *
 * 差分の引き継ぎ（Q-2）: 転送表が変わるたびに全履歴を読み直すと、変更が
 * あった回のコストが履歴の長さに比例してしまう。そのためキャッシュには
 * 項目ごとの日時だけでなく、その時点の表の内容（entries）も保存し、
 * 次回は内容が変わっていない項目の日時を引き継ぐ。読み直すのは、
 * キャッシュ時点の最新コミットより新しいコミットと、その境界の版だけ。
 * それで決まらない項目（まれ）だけ古い版へ走査を続ける。
 * 戻り値: Map<slug, unix秒>。git が使えない等で取れなければ null。
 */
export function collectRedirectTimes({ cwd, file, cacheFile }) {
  const abs = path.resolve(cwd, file);
  if (!fs.existsSync(abs)) return null;
  let top;
  try {
    top = git(path.dirname(abs), ['rev-parse', '--show-toplevel']).trim();
  } catch {
    return null;
  }
  const rel = path.relative(top, abs).split(path.sep).join('/');
  if (rel.startsWith('..')) return null;

  let content;
  try {
    content = fs.readFileSync(abs, 'utf-8');
  } catch {
    return null;
  }
  const fileSha = createHash('sha256').update(content).digest('hex');
  const current = parseRedirectEntries(content);

  let commits;
  try {
    const out = git(top, ['log', '--format=%H%x1f%ct', '--', rel]);
    commits = out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [hash, ct] = l.split('\x1f');
        return { hash, time: Number(ct) || 0 };
      });
  } catch {
    return null;
  }
  const headKey = commits[0]?.hash ?? '';

  let cache = null;
  if (cacheFile) {
    try {
      cache = JSON.parse(fs.readFileSync(cacheFile, 'utf-8'));
    } catch {
      cache = null;
    }
  }
  if (cache && cache.head === headKey && cache.fileSha === fileSha && cache.times) {
    return new Map(Object.entries(cache.times).map(([k, v]) => [k, Number(v)]));
  }

  const times = new Map();
  const remaining = new Set(current.keys());
  // キャッシュが使える場合は、内容が変わっていない項目の日時を引き継ぐ。
  // remaining に残るのは新規・変更項目だけで、それらは新しいコミットと
  // キャッシュ時点の境界の版までで通常は決まる
  if (cache && cache.times && cache.entries && cache.head) {
    const idx = commits.findIndex((c) => c.hash === cache.head);
    if (idx >= 0) {
      const cachedEntries = new Map(Object.entries(cache.entries));
      const cachedTimes = new Map(Object.entries(cache.times).map(([k, v]) => [k, Number(v)]));
      for (const slug of [...remaining]) {
        if (cachedEntries.get(slug) === current.get(slug) && cachedTimes.has(slug)) {
          times.set(slug, cachedTimes.get(slug));
          remaining.delete(slug);
        }
      }
    }
  }

  // 新しい版から古い版へ辿る。ある版で消えた（または転送先が違う）項目は、
  // 1つ新しい版のコミットで現れたものとする
  let prevTime = commits[0]?.time ?? 0;
  for (let i = 0; i < commits.length; i++) {
    if (!remaining.size) break;
    // キャッシュの境界までは新しい順に読み、境界で止まれば古い版は読まない。
    // 境界で決まらない項目がある場合だけ、そのまま古い版へ続ける
    const c = commits[i];
    let version;
    try {
      version = parseRedirectEntries(git(top, ['show', `${c.hash}:${rel}`]));
    } catch {
      continue;
    }
    for (const slug of [...remaining]) {
      if (!version.has(slug) || version.get(slug) !== current.get(slug)) {
        times.set(slug, prevTime);
        remaining.delete(slug);
      }
    }
    prevTime = c.time;
  }
  for (const slug of remaining) times.set(slug, prevTime);

  if (cacheFile) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(
        cacheFile,
        JSON.stringify({
          version: 2,
          head: headKey,
          fileSha,
          times: Object.fromEntries(times),
          entries: Object.fromEntries(current),
        }),
      );
    } catch {
      /* キャッシュは書けなくてもよい */
    }
  }
  return times;
}
