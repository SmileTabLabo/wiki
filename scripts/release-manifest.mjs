/**
 * 配信直前のファイル群を測る。成果物の外で manifest を保存し、転送後は
 * verifyRelease で同じファイルがそろっていることを確かめる。署名の代用ではない。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// https://developers.cloudflare.com/pages/platform/limits/ (Free)
// https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
export const capabilities = Object.freeze({
  'cloudflare-pages': Object.freeze({
    files: 20_000, maxFileBytes: 25 * 1024 * 1024,
    staticRedirects: 2_000, dynamicRedirects: 100, maxRedirectLine: 1_000,
    headerRules: 100, maxHeaderLine: 2_000,
  }),
  'github-pages': Object.freeze({ bytes: 1_000_000_000 }),
});

export const sha256 = data => createHash('sha256').update(data).digest('hex');

/** 相対パスの昇順。各階層の名前と、現在のファイルの内容だけをメモリに持つ。 */
export function* releaseFiles(dir, prefix = '') {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('成果物には実ディレクトリを指定してください');
  const names = fs.readdirSync(dir, { withFileTypes: true }).map(e => {
    if (!e.isDirectory() && !e.isFile()) throw new Error('公開できるのは通常ファイルだけです: ' + e.name);
    return e.name + (e.isDirectory() ? '/' : '');
  }).sort();
  for (const name of names) {
    const file = path.join(dir, name);
    if (name.endsWith('/')) yield* releaseFiles(file, prefix + name);
    else yield { key: prefix + name, body: fs.readFileSync(file) };
  }
}

function countRules(stats, key, body) {
  for (const line of body.toString('utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (key === '_headers') {
      if (!/^\s/.test(line)) stats.headerRules++;
      stats.maxHeaderLine = Math.max(stats.maxHeaderLine, line.length);
    } else {
      const from = line.trim().split(/\s+/, 1)[0];
      if (/\*|\/:/.test(from)) stats.dynamicRedirects++;
      else stats.staticRedirects++;
      stats.maxRedirectLine = Math.max(stats.maxRedirectLine, line.length);
    }
  }
}

/**
 * onEntry で個別ファイルの検証情報を JSON Lines 等へ逐次出力できる。
 * ファイルの mtime、絶対パス、処理時刻はハッシュに含めない。
 */
export function summarizeRelease(entries, { sourceCommit = '', base = '/', requireIndex = false, onEntry } = {}) {
  if (typeof base !== 'string' || !/^\/(?:[\w.-]+\/)*$/.test(base) || base.split('/').some(s => s === '.' || s === '..')) {
    throw new Error('基準パスが不正です: ' + base);
  }
  if (typeof sourceCommit !== 'string') throw new Error('コミットの指定が不正です');
  const stats = {
    version: 1, sourceCommit, base, files: 0, bytes: 0, maxFileBytes: 0, largest: null,
    staticRedirects: 0, dynamicRedirects: 0, maxRedirectLine: 0, headerRules: 0, maxHeaderLine: 0,
    index: null,
  };
  const hash = createHash('sha256').update(JSON.stringify([stats.version, sourceCommit, base]) + '\n');
  let previous = '', indexRoot;
  for (const { key, body } of entries) {
    if (key <= previous || /[\\\x00-\x1f]/.test(key) || key.split('/').some(s => !s || s === '.' || s === '..')) {
      throw new Error('成果物のパスまたは並び順が不正です: ' + key);
    }
    previous = key;
    if (key === '_headers' || key === '_redirects') countRules(stats, key, body);
    if (key.startsWith('_wiki-index/')) {
      const generation = /^_wiki-index\/([0-9a-f]{40})\//.exec(key)?.[1] ?? '';
      const root = generation ? '_wiki-index/' + generation + '/' : '_wiki-index/';
      if (indexRoot && indexRoot !== root) throw new Error('検索索引に複数の版が混在しています');
      indexRoot = root;
      if (key === root + 'manifest.json') {
        const m = JSON.parse(body.toString('utf8'));
        if (typeof m?.hash !== 'string' || !m.hash || (generation && generation !== m.sourceCommit) ||
            (sourceCommit && sourceCommit !== m.sourceCommit)) {
          throw new Error('検索索引が公開するコミットと一致しません');
        }
        stats.index = { path: key, sourceCommit: m.sourceCommit ?? '', hash: m.hash };
      }
    }
    stats.files++;
    stats.bytes += body.length;
    if (!stats.largest || body.length > stats.maxFileBytes) {
      stats.maxFileBytes = body.length;
      stats.largest = key;
    }
    const row = { key, bytes: body.length, sha256: sha256(body) };
    hash.update(JSON.stringify(row) + '\n');
    onEntry?.(row);
  }
  if (!stats.files) throw new Error('公開するファイルがありません');
  if ((requireIndex || indexRoot) && !stats.index) throw new Error('公開用の検索索引がありません');
  return { ...stats, sha256: hash.digest('hex') };
}

export function createReleaseManifest(dir, options) {
  return summarizeRelease(releaseFiles(dir), options);
}

export function verifyRelease(dir, manifest, { sourceCommit = manifest.sourceCommit, base = manifest.base, requireIndex = false } = {}) {
  const actual = createReleaseManifest(dir, { sourceCommit, base, requireIndex });
  if (!isDeepStrictEqual(actual, manifest)) throw new Error('成果物がリリース情報と一致しません');
  return actual;
}

/** 容量とルール数の事前検査。転送量、実行時間、プランの契約状況は判定しない。 */
export function checkAdmission(manifest, target) {
  if (!Object.hasOwn(capabilities, target)) throw new Error('未対応の配信先です: ' + target);
  if (manifest?.version !== 1 || !Number.isSafeInteger(manifest.files) || manifest.files < 1) {
    throw new Error('リリース情報の形式が不正です');
  }
  const errors = [], warnings = [];
  for (const [metric, limit] of Object.entries(capabilities[target])) {
    const n = manifest[metric];
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('計測値が不正です: ' + metric);
    const detail = metric === 'maxFileBytes' ? ' (' + manifest.largest + ')' : '';
    const message = target + ' ' + metric + ': ' + n + '/' + limit + detail;
    if (n > limit) errors.push(message);
    else if (n >= limit * 0.8) warnings.push(message);
  }
  return { target, ok: !errors.length, errors, warnings };
}

export function assertAdmission(manifest, target) {
  const report = checkAdmission(manifest, target);
  if (!report.ok) throw new Error('配信上限を超えています: ' + report.errors.join(', '));
  return report;
}
