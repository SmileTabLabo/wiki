/**
 * 通常ビルドは記事と同じ版の data/media-snapshot.json だけを読む。
 * --review は手元の Git オブジェクトから審査用の候補を標準出力に出す。
 * --bundle は許可済みの画像だけを検証して公開用の m/ に置く。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { siteConfig } from '../site.config.mjs';
import { JSDELIVR_MAX, MEDIA_EXTS } from '../src/lib/media-resolve.js';

const snapshot = path.resolve(process.env.DATA_DIR ?? 'data', 'media-snapshot.json');
const manifest = path.resolve(process.env.STL_CACHE_DIR ?? '.cache', 'media.json');
const maxImage = 5 * 1024 * 1024;
// 同梱は審査済み画像の一部だけ。公開先の枠とは別に、取得と作業領域を制限する。
const maxBundle = 128 * 1024 * 1024;
const maxFiles = 512;
const mime = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function location(sha, ext, commit) {
  if (typeof sha !== 'string' || !/^[a-f0-9]{64}$/.test(sha) || !MEDIA_EXTS.includes(ext) ||
      typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error('SHA-256、拡張子または固定コミットが不正です');
  }
  return {
    repo: siteConfig.MEDIA_REPO_PREFIX + sha[0],
    path: sha.slice(0, 2) + '/' + sha + '.' + ext,
    commit,
  };
}

function readManifest() {
  const doc = JSON.parse(fs.readFileSync(snapshot, 'utf8'));
  if (doc?.version !== 1 || !Array.isArray(doc.files)) throw new Error('メディア台帳の形式が不正です');
  const byHash = {};
  let count = 0, bytes = 0;
  for (const row of doc.files) {
    const { sha256: sha, ext, commit, size, delivery } = row;
    const info = location(sha, ext, commit);
    if (byHash[sha] || Object.keys(row).length !== 5 || !['bundle', 'jsdelivr'].includes(delivery) ||
        !Number.isSafeInteger(size) || size < 1 || size > JSDELIVR_MAX) {
      throw new Error('台帳の重複または不正な項目: ' + sha);
    }
    if (delivery === 'bundle') {
      if (!Object.hasOwn(mime, ext) || size > maxImage || info.repo !== 'SmileTabLabo/wiki-media-' + sha[0]) {
        throw new Error('同梱を許可できない画像です: ' + sha);
      }
      bytes += size;
      if (++count > maxFiles || bytes > maxBundle) {
        throw new Error('同梱画像が512件または128MiBを超えます。配信方法を見直してください');
      }
      if (process.env.WIKI_BUNDLE_MEDIA === '1') info.bundledUrl = siteConfig.SITE_BASE + 'm/' + sha + '.' + ext;
    }
    byHash[sha] = { ...info, size };
  }
  return { version: 1, repos: {}, byHash };
}

// Git の作業ツリーや HEAD は読まない。部分クローンの遅延取得も禁止する。
function review(logical, commit) {
  const match = /^\/m\/([a-f0-9]{64})\.([a-z0-9]{2,5})$/.exec(logical);
  if (!match || !process.env.MEDIA_REPOS_DIR) throw new Error('MEDIA_REPOS_DIR と /m/<sha256>.<ext> が必要です');
  const [, sha256, ext] = match;
  const info = location(sha256, ext, commit);
  const cwd = path.resolve(process.env.MEDIA_REPOS_DIR, 'wiki-media-' + sha256[0]);
  if (!fs.existsSync(path.join(cwd, '.git'))) throw new Error('ローカルリポジトリがありません');
  const git = (...args) => execFileSync('git', ['cat-file', ...args], {
    cwd, maxBuffer: JSDELIVR_MAX, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
  });
  const spec = commit + ':' + info.path;
  if (git('-t', commit).toString().trim() !== 'commit') throw new Error('コミットではありません');
  const size = Number(git('-s', spec));
  if (!Number.isSafeInteger(size) || size < 1 || size > JSDELIVR_MAX) throw new Error('サイズが不正です');
  if (digest(git('blob', spec)) !== sha256) throw new Error('SHA-256 が一致しません');
  console.log(JSON.stringify({ sha256, ext, commit, size, delivery: 'jsdelivr' }, null, 2));
}

function isImage(bytes, ext) {
  const starts = (signature) => bytes.subarray(0, signature.length).equals(signature);
  if (ext === 'webp') return starts(Buffer.from('RIFF')) && bytes.toString('latin1', 8, 12) === 'WEBP';
  if (ext === 'png') return starts(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (ext === 'gif') return /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6));
  return (ext === 'jpg' || ext === 'jpeg') && starts(Buffer.from('ffd8ff', 'hex'));
}

async function download(info, ext, signal) {
  const url = 'https://raw.githubusercontent.com/' + info.repo + '/' + info.commit + '/' + info.path;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
  const length = response.headers.get('content-length');
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== mime[ext] ||
      (length !== null && Number(length) !== info.size)) {
    throw new Error('画像の取得に失敗しました: ' + info.path);
  }
  const bytes = Buffer.alloc(info.size);
  let offset = 0;
  for await (const chunk of response.body) {
    if (offset + chunk.length > info.size) throw new Error('画像が台帳より大きくなっています');
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== info.size) throw new Error('画像のデータが不足しています');
  return bytes;
}

function prepareDirectory(dir, approved) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('画像の出力先が不正です');
  for (const name of fs.readdirSync(dir)) {
    if (approved.has(name)) continue;
    if (!/^[a-f0-9]{64}\.(webp|png|jpe?g|gif)$/.test(name)) throw new Error('未知の同梱ファイル: ' + name);
    fs.unlinkSync(path.join(dir, name));
  }
}

function writeVerified(file, bytes) {
  const tmp = file + '.' + process.pid;
  fs.writeFileSync(tmp, bytes, { flag: 'wx' });
  fs.renameSync(tmp, file);
}

async function packageImage(out, cache, info, signal) {
  const name = path.basename(info.path);
  const sha = name.slice(0, 64), ext = name.slice(65);
  const valid = (bytes) => bytes.length === info.size && digest(bytes) === sha && isImage(bytes, ext);
  const verifiedCopy = (file) => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isFile()) throw new Error('画像の保存先が不正です: ' + name);
    if (stat.size !== info.size) return;
    const bytes = fs.readFileSync(file);
    if (valid(bytes)) return bytes;
  };
  // フルビルドや夜間照合で dist が空でも、検証済みの同じバイト列なら再取得しない。
  const file = path.join(out, name), cacheFile = path.join(cache, name);
  const cached = verifiedCopy(cacheFile), current = verifiedCopy(file);
  const bytes = cached ?? current ?? await download(info, ext, signal);
  if (!cached && !current && !valid(bytes)) throw new Error('画像の SHA-256 または形式が一致しません: ' + name);
  if (!cached) writeVerified(cacheFile, bytes);
  if (!current) writeVerified(file, bytes);
}

async function bundle(dir, data) {
  if (process.env.WIKI_BUNDLE_MEDIA !== '1' || !fs.lstatSync(dir).isDirectory() ||
      fs.readFileSync(manifest, 'utf8') !== JSON.stringify(data)) {
    throw new Error('同梱設定またはビルド時の台帳が一致しません');
  }
  const out = path.resolve(dir, 'm'); // 予約済みの出力先
  const cache = path.join(path.dirname(manifest), 'verified-media');
  const images = Object.values(data.byHash).filter((info) => info.bundledUrl);
  const approved = new Set(images.map((info) => path.basename(info.path)));
  prepareDirectory(out, approved);
  prepareDirectory(cache, approved);
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
  const queue = images.values();
  async function worker() {
    for (const info of queue) {
      signal.throwIfAborted();
      await packageImage(out, cache, info, signal);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, images.length) }, worker));
  } finally {
    controller.abort();
  }
  console.log('[media] 同梱画像: ' + approved.size + ' 件');
}

async function main(args) {
  if (args.length === 3 && args[0] === '--review') return review(args[1], args[2]);
  if (process.env.STL_MEDIA_MANIFEST && path.resolve(process.env.STL_MEDIA_MANIFEST) !== manifest) {
    throw new Error('公開時に別のメディア台帳は指定できません');
  }
  const data = readManifest();
  if (args.length === 2 && args[0] === '--bundle') return bundle(args[1], data);
  if (args.length) throw new Error('引数を確認してください');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  const tmp = manifest + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data), { flag: 'wx' });
  fs.renameSync(tmp, manifest);
  console.log('[media] 台帳を生成: ' + Object.keys(data.byHash).length + ' 件');
}

main(process.argv.slice(2)).catch((e) => {
  console.error('[media] 台帳の生成に失敗: ' + e.message);
  process.exitCode = 1;
});
