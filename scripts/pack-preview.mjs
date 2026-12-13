/**
 * 配信経路を変えずに、静的に残すファイルとまとめて保管する記事を分けて試す。
 * node scripts/pack-preview.mjs dist out/preview
 * 出力先は新規ディレクトリに限る。Pages 単体には URL から記事を復元する機能が
 * ないので、この出力を本番へ直接アップロードしてはいけない。
 */
import fs from 'node:fs';
import path from 'node:path';
import { slugProblem } from '../src/lib/slug.js';
import { releaseFiles, sha256, summarizeRelease } from './release-manifest.mjs';

const maxPages = 1024;
const maxBytes = 4 * 1024 * 1024;
const isArticle = key => {
  const [first] = key.split('/');
  return !slugProblem(first) && key.endsWith('/index.html');
};

/** write(key, bytes) は同期。計測時は同じ計算を通して出力を捨ててもよい。 */
export function packEntries(entries, { write, keep = new Set(), ...options }) {
  const packs = [];
  let pages = 0, staticFiles = 0, packedBytes = 0;
  let rows = [], parts = [], offset = 0;
  function flush() {
    if (!rows.length) return;
    const body = Buffer.concat(parts, offset);
    const hash = sha256(body);
    const index = Buffer.from(JSON.stringify(rows));
    const indexHash = sha256(index);
    write('packs/' + hash + '.bin', body);
    write('packs/' + indexHash + '.json', index);
    packs.push({ first: rows[0].key, last: rows.at(-1).key, hash, indexHash, bytes: offset });
    packedBytes += offset + index.length;
    rows = [];
    parts = [];
    offset = 0;
  }
  function* partition() {
    for (const item of entries) {
      // summarizeRelease がキーを検査した後にだけ書き出す。
      yield item;
      const { key, body } = item;
      if (!isArticle(key) || keep.has(key.split('/')[0])) {
        write('static/' + key, body);
        staticFiles++;
        continue;
      }
      if (!body.length || body.length > maxBytes) throw new Error('記事のサイズが範囲外です: ' + key);
      if (offset + body.length > maxBytes) flush();
      rows.push({ key, offset, length: body.length, hash: sha256(body) });
      parts.push(body);
      pages++;
      offset += body.length;
      // パス由来の境界で区切り直す。先頭への挿入で後続の全パックがずれるのを抑える。
      if (rows.length >= maxPages || sha256(key).startsWith('00')) flush();
    }
    flush();
  }
  const release = summarizeRelease(partition(), options);
  return { version: 1, mode: 'local-preview', release, pages, staticFiles, packedBytes, packs };
}

export function buildPreview(dir, dest, options = {}) {
  const source = fs.realpathSync(dir);
  const out = path.resolve(dest);
  const relative = path.relative(source, path.join(fs.realpathSync(path.dirname(out)), path.basename(out)));
  if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error('出力先は元の成果物の外に置いてください');
  }
  fs.mkdirSync(out);
  fs.mkdirSync(path.join(out, 'packs'));
  const result = packEntries(releaseFiles(source), {
    ...options,
    write(key, body) {
      const file = path.join(out, key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, body);
    },
  });
  // すべての書き込みが成功してから入口を作る。
  fs.writeFileSync(path.join(out, 'preview.json'), JSON.stringify(result) + '\n', { flag: 'wx' });
  return result;
}

/**
 * ローカルの復元テスト用。信頼済みの preview を使う。固定ページと未知の URL は null。
 * 1 件の検索につき索引は 1 枚だけ読み、本文は該当範囲の SHA-256 を検証して返す。
 */
export function readPackedPage(dir, preview, pathname) {
  if (preview.version !== 1 || preview.mode !== 'local-preview') throw new Error('未対応のプレビュー形式です');
  const { packs, release: { base } } = preview;
  if (!pathname.startsWith(base) || !pathname.endsWith('/')) return null;
  const key = pathname.slice(base.length) + 'index.html';
  let low = 0, high = packs.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (packs[mid].last < key) low = mid + 1;
    else high = mid;
  }
  const pack = packs[low];
  if (!pack || key < pack.first) return null;
  if (![pack.hash, pack.indexHash].every(h => /^[a-f0-9]{64}$/.test(h))) throw new Error('パックの識別子が不正です');
  const index = fs.readFileSync(path.join(dir, 'packs', pack.indexHash + '.json'));
  if (sha256(index) !== pack.indexHash) throw new Error('パックの索引が一致しません');
  const row = JSON.parse(index.toString('utf8')).find(entry => entry.key === key);
  if (!row) return null;
  const fd = fs.openSync(path.join(dir, 'packs', pack.hash + '.bin'), 'r');
  try {
    const body = Buffer.alloc(row.length);
    let read = 0;
    while (read < body.length) {
      const n = fs.readSync(fd, body, read, body.length - read, row.offset + read);
      if (!n) throw new Error('パックの記事が途中で切れています');
      read += n;
    }
    if (sha256(body) !== row.hash) throw new Error('パックの記事が一致しません');
    return body;
  } finally {
    fs.closeSync(fd);
  }
}

if (import.meta.main) {
  const [, , dir, dest] = process.argv;
  if (!dir || !dest) throw new Error('node scripts/pack-preview.mjs dist out/preview');
  const { pages, staticFiles, packedBytes, packs } = buildPreview(dir, dest, {
    base: process.env.SITE_BASE || '/', sourceCommit: process.env.GITHUB_SHA,
  });
  console.log(JSON.stringify({ pages, staticFiles, packedBytes, packs: packs.length }));
}
