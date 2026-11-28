/**
 * 規模計測（W-25）。合成コンテンツ（git 履歴つき）で次を測る:
 * - 全ビルドと差分ビルド（1ページの変更、カテゴリの名称変更）の時間
 * - 配信先ごとのファイル数と総量（本体 dist / 検索 out/search）
 * - 最大のページのサイズ（全体とカテゴリページ）
 * - 検索1回あたりの転送量（構造化候補と全文検索、それぞれ代表クエリ）
 * - メディアの件数
 * 本体のファイル数が上限（既定 20,000）の80%を超えたら警告する。
 *
 *   node scripts/measure.mjs [--scales 1000,10000] [--commits-ratio 10] [--report measurements-report.md]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { tokenize } from '../src/lib/tokenize.js';
import { fnv1a, shardOf, scoreResults, scoreResultsOr } from '../src/lib/search-core.js';
import { queryKeys } from '../src/lib/normalize.js';

const args = process.argv.slice(2);
const val = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const SCALES = val('--scales', '1000').split(',').map(Number);
const COMMITS_RATIO = Number(val('--commits-ratio', 10));
const REPORT = val('--report', '');
const FILE_LIMIT = Number(process.env.FILE_LIMIT ?? 20000);
const ROOT = process.cwd();

function dirStats(dir) {
  let files = 0;
  let bytes = 0;
  let maxHtml = 0;
  let maxCategoryHtml = 0;
  let maxFile = 0;
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        files++;
        const size = fs.statSync(p).size;
        bytes += size;
        maxFile = Math.max(maxFile, size);
        if (e.name === 'index.html') {
          maxHtml = Math.max(maxHtml, size);
          if (path.relative(dir, p).startsWith('cat-')) maxCategoryHtml = Math.max(maxCategoryHtml, size);
        }
      }
    }
  };
  walk(dir);
  return { files, bytes, maxHtml, maxCategoryHtml, maxFile };
}

function runTimed(cmdArgs, env) {
  const t = Date.now();
  execFileSync(process.execPath, cmdArgs, { cwd: ROOT, env, stdio: 'pipe', maxBuffer: 512 * 1024 * 1024 });
  return Date.now() - t;
}

const fileSize = (p) => (fs.existsSync(p) ? fs.statSync(p).size : 0);

const gzipSize = (p) => (fs.existsSync(p) ? gzipSync(fs.readFileSync(p)).length : 0);

/** 分割シャード（{"split": N}）を含めた実ファイルの一覧を返す */
function shardFiles(searchDir, rel) {
  const p = path.join(searchDir, rel);
  if (!fs.existsSync(p)) return [];
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf-8'));
    if (j && typeof j === 'object' && !Array.isArray(j) && typeof j.split === 'number') {
      const base = rel.replace(/\.json$/, '');
      return [p, ...Array.from({ length: j.split }, (_, i) => path.join(searchDir, `${base}.${i}.json`))];
    }
  } catch {
    /* 通常のシャード */
  }
  return [p];
}

/** 検索1回の転送量を、生成済みの索引ファイルの実サイズから見積もる（生と gzip） */
function searchTransfer(searchDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(searchDir, 'manifest.json'), 'utf-8'));
  const stop = new Set(manifest.stopTerms ?? []);
  const manifestPath = path.join(searchDir, 'manifest.json');
  // 構造化候補: 代表クエリ「X100」で引く s/ シャード。
  // 問い合わせキーは queryKeys（3文字キー）で測る（M-6）
  let suggest = fileSize(manifestPath);
  let suggestGz = gzipSize(manifestPath);
  for (const k of queryKeys('X100')) {
    for (const f of shardFiles(searchDir, `s/${k}.json`)) {
      suggest += fileSize(f);
      suggestGz += gzipSize(f);
    }
  }
  // 全文検索の代表クエリは、転置リストを実際に取得する語で測る（M-3）。
  // 「基板」はフィクスチャの約1割のページに出る語。
  // （旧代表クエリ「シリアルコンソール」は全ページに出る除外語だけで
  // できており、転置リストを1件も取得しない測り方になっていた）
  const tokens = [...new Set(tokenize('基板'))].filter((t) => !stop.has(t));
  let full = fileSize(manifestPath);
  let fullGz = gzipSize(manifestPath);
  const postingsList = [];
  const shardNums = new Set();
  for (const term of tokens) {
    const n = shardOf(term, manifest.termShards);
    if (!shardNums.has(n)) {
      shardNums.add(n);
      // 分割されている場合はパートも含めて数える
      for (const f of shardFiles(searchDir, `t/${n}.json`)) {
        full += fileSize(f);
        fullGz += gzipSize(f);
      }
    }
    let shard = JSON.parse(fs.readFileSync(path.join(searchDir, 't', `${n}.json`), 'utf-8'));
    if (typeof shard.split === 'number') {
      // 分割されたシャードは語ごとに投稿を結合して戻す
      const merged = {};
      for (let i = 0; i < shard.split; i++) {
        const part = JSON.parse(fs.readFileSync(path.join(searchDir, 't', `${n}.${i}.json`), 'utf-8'));
        for (const [t2, p2] of Object.entries(part)) {
          merged[t2] = { ...(merged[t2] ?? {}), ...p2 };
        }
      }
      shard = merged;
    }
    postingsList.push({ term, postings: shard[term] ?? {} });
  }
  const hits = scoreResults(postingsList, manifest.docCount).slice(0, 20);
  const docShards = new Set(hits.map((h) => shardOf(h.slug, manifest.docShards)));
  for (const n of docShards) {
    for (const f of shardFiles(searchDir, `d/${n}.json`)) {
      full += fileSize(f);
      fullGz += gzipSize(f);
    }
  }
  // 除外語だけのクエリ（「シリアルコンソール」）: クライアントは語ごとの
  // 専用ファイル（x/）を取得して検索する（M-3）。その転送量も測る
  const stopTokens = [...new Set(tokenize('シリアルコンソール'))].filter((t) => stop.has(t));
  let stopOnly = fileSize(manifestPath);
  let stopOnlyGz = gzipSize(manifestPath);
  const stopPostings = [];
  for (const term of stopTokens) {
    const hex = fnv1a(term).toString(16);
    const merged = {};
    for (const f of shardFiles(searchDir, `x/${hex}.json`)) {
      stopOnly += fileSize(f);
      stopOnlyGz += gzipSize(f);
      try {
        const j = JSON.parse(fs.readFileSync(f, 'utf-8'));
        if (j?.[term]) Object.assign(merged, j[term]);
      } catch {
        /* 分割ヘッダ等 */
      }
    }
    stopPostings.push({ term, postings: merged });
  }
  // クライアントと同じく、AND が空なら OR の合計スコアで代替表示する（R-1）
  let stopRanked = scoreResults(stopPostings, manifest.docCount);
  let stopFallback = false;
  if (!stopRanked.length && stopPostings.length > 1) {
    stopRanked = scoreResultsOr(stopPostings, manifest.docCount);
    stopFallback = stopRanked.length > 0;
  }
  const stopHits = stopRanked.slice(0, 20);
  const stopDocShards = new Set(stopHits.map((h) => shardOf(h.slug, manifest.docShards)));
  for (const n of stopDocShards) {
    for (const f of shardFiles(searchDir, `d/${n}.json`)) {
      stopOnly += fileSize(f);
      stopOnlyGz += gzipSize(f);
    }
  }
  return {
    suggest, suggestGz, full, fullGz, hits: hits.length,
    stopOnly, stopOnlyGz, stopHits: stopHits.length, stopFallback,
    fetchedPostings: postingsList.reduce((a, p) => a + Object.keys(p.postings).length, 0),
  };
}

const rows = [];
for (const scale of SCALES) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `stl-measure-${scale}-`));
  const fx = path.join(tmp, 'fixtures');
  const commits = scale * COMMITS_RATIO;
  execFileSync(
    process.execPath,
    ['scripts/gen-fixtures.mjs', '--pages', String(scale), '--images', String(Math.floor(scale / 10)), '--commits', String(commits), '--out', fx],
    { cwd: ROOT, stdio: 'pipe' },
  );
  const env = {
    ...process.env,
    CONTENT_DIR: path.join(fx, 'content'),
    DATA_DIR: path.join(fx, 'data'),
    STL_DIST_DIR: path.join(tmp, 'dist'),
    STL_CACHE_DIR: path.join(tmp, 'cache'),
    STL_SEARCH_OUT: path.join(tmp, 'search'),
    STL_MEDIA_MANIFEST: path.join(fx, 'media-manifest.json'),
  };
  const fullMs = runTimed(['scripts/build.mjs', '--skip-media'], env);
  const dist = dirStats(path.join(tmp, 'dist'));
  const search = dirStats(path.join(tmp, 'search'));
  const transfer = searchTransfer(path.join(tmp, 'search'));
  // 差分1: 1ページの本文変更
  const onePage = path.join(fx, 'content/device/device-0.md');
  fs.appendFileSync(onePage, '\n追記。\n');
  const diffMs = runTimed(['scripts/build.mjs', '--skip-media'], env);
  // 差分2: カテゴリの名称変更（所属ページ全部の指紋に効く）
  const catFile = path.join(fx, 'content/category/cat-0.md');
  fs.writeFileSync(catFile, fs.readFileSync(catFile, 'utf-8').replace('カテゴリ0', 'カテゴリ0改'));
  const catMs = runTimed(['scripts/build.mjs', '--skip-media'], env);
  const mediaCount = Math.floor(scale / 10);
  const warn = dist.files > FILE_LIMIT * 0.8 ? ' ⚠ 上限の80%超過' : '';
  const pagesTotal = scale + Math.min(50, Math.max(5, Math.floor(scale / 20))) + 10;
  const row = {
    scale,
    commits,
    pagesTotal,
    fullMs,
    diffMs,
    catMs,
    distFiles: dist.files,
    distBytes: dist.bytes,
    searchFiles: search.files,
    searchBytes: search.bytes,
    maxHtml: dist.maxHtml,
    maxCategoryHtml: dist.maxCategoryHtml,
    searchMaxFile: search.maxFile,
    suggestBytes: transfer.suggest,
    suggestGzBytes: transfer.suggestGz,
    fulltextBytes: transfer.full,
    fulltextGzBytes: transfer.fullGz,
    stopOnlyBytes: transfer.stopOnly,
    stopOnlyGzBytes: transfer.stopOnlyGz,
    stopHits: transfer.stopHits,
    stopFallback: transfer.stopFallback,
    mediaCount,
    warn,
  };
  rows.push(row);
  console.log(
    `[measure] ${scale} ページ（コミット ${commits}）: 全ビルド ${(fullMs / 1000).toFixed(1)}s、差分1ページ ${(diffMs / 1000).toFixed(1)}s、差分カテゴリ名 ${(catMs / 1000).toFixed(1)}s、dist ${dist.files} ファイル/${(dist.bytes / 1024 / 1024).toFixed(1)}MB、検索 ${search.files} ファイル/${(search.bytes / 1024 / 1024).toFixed(1)}MB（最大 ${(search.maxFile / 1024).toFixed(1)}KB）、最大ページ ${(dist.maxHtml / 1024).toFixed(1)}KB、検索転送 候補 ${(transfer.suggest / 1024).toFixed(1)}KB（gzip ${(transfer.suggestGz / 1024).toFixed(1)}KB）/ 全文 ${(transfer.full / 1024).toFixed(1)}KB（gzip ${(transfer.fullGz / 1024).toFixed(1)}KB、転置 ${transfer.fetchedPostings} 件）/ 除外語のみ ${(transfer.stopOnly / 1024).toFixed(1)}KB（gzip ${(transfer.stopOnlyGz / 1024).toFixed(1)}KB）${warn}`,
  );
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (REPORT) {
  const kb = (n) => `${(n / 1024).toFixed(1)}KB`;
  const mb = (n) => `${(n / 1024 / 1024).toFixed(1)}MB`;
  const lines = [
    `# 計測結果（${new Date().toISOString()}）`,
    '',
    '| ページ数 | コミット数 | 全ビルド | 差分（1ページ変更） | 差分（カテゴリ名称変更） | dist ファイル数 | dist 総量 | 検索ファイル数 | 検索総量 | 検索最大ファイル | 最大ページ | 最大カテゴリページ | 検索転送（候補） | 検索転送（候補・gzip） | 検索転送（全文） | 検索転送（全文・gzip） | 検索転送（除外語のみ） | 検索転送（除外語のみ・gzip） | 除外語クエリ結果件数 | 除外語クエリ OR 代替 | メディア件数 |',
    '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|---:|',
    ...rows.map(
      (r) =>
        `| ${r.pagesTotal} | ${r.commits} | ${(r.fullMs / 1000).toFixed(1)}s | ${(r.diffMs / 1000).toFixed(1)}s | ${(r.catMs / 1000).toFixed(1)}s | ${r.distFiles} | ${mb(r.distBytes)} | ${r.searchFiles} | ${mb(r.searchBytes)} | ${kb(r.searchMaxFile)} | ${kb(r.maxHtml)} | ${kb(r.maxCategoryHtml)} | ${kb(r.suggestBytes)} | ${kb(r.suggestGzBytes)} | ${kb(r.fulltextBytes)} | ${kb(r.fulltextGzBytes)} | ${kb(r.stopOnlyBytes)} | ${kb(r.stopOnlyGzBytes)} | ${r.stopHits} | ${r.stopFallback ? 'あり' : 'なし'} | ${r.mediaCount} |`,
    ),
    '',
  ];
  fs.writeFileSync(path.join(ROOT, REPORT), lines.join('\n'));
  console.log(`[measure] レポートを書きました: ${REPORT}`);
}
