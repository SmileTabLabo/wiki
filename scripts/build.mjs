/**
 * ビルド基盤（W-20）。差分ビルド + 配信前の検証。
 *
 *   node scripts/build.mjs [--full] [--check] [--verify-against <dir>]
 *                          [--skip-media] [--skip-index]
 *
 * ページごとの指紋（依存する入力のハッシュ）を .cache/fingerprints.json に持ち、
 * 変わったページだけを Astro に描画させる（STL_RENDER_LIST）。
 * コード版・設定が変わった場合と、キャッシュが無い場合は全ビルドする。
 * --check は一時ディレクトリへ全ビルドして検証だけを行い、成果物もキャッシュも残さない。
 * --verify-against は全ビルドの結果を指定ディレクトリと比較する（W-21 の夜間照合）。
 * グラフの構築は描画側と共有の graph-core.js を使う（N-22）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadContent, parseYamlText } from '../src/lib/load.js';
import { resolveRedirects } from '../src/lib/redirects.js';
import { buildGraphModel, sortByName, pageDisplayName } from '../src/lib/graph-core.js';
import { collectHistory, collectRedirectTimes, slugFromContentPath } from '../src/lib/gitlog-core.js';
import { resolveMediaUrl, validateLedgerEntry } from '../src/lib/media-resolve.js';
import { siteConfig } from '../site.config.mjs';
import { siteHeaders } from './deploy/headers.mjs';
import { prepareDeploy } from './deploy/index.mjs';

process.env.STL_BUILD = '1';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
function argVal(name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
const ROOT = process.cwd();
const DIST = path.resolve(ROOT, process.env.STL_DIST_DIR ?? 'dist');
const CACHE_DIR = path.resolve(ROOT, process.env.STL_CACHE_DIR ?? '.cache');
const SEARCH_OUT = path.resolve(ROOT, process.env.STL_SEARCH_OUT ?? 'out/search');
const CONTENT_DIR = process.env.CONTENT_DIR ? path.resolve(ROOT, process.env.CONTENT_DIR) : path.join(ROOT, 'content');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(ROOT, process.env.DATA_DIR) : path.join(ROOT, 'data');
const FP_FILE = path.join(CACHE_DIR, 'fingerprints.json');
// 並行実行が衝突しないよう、作業ディレクトリはプロセスごとに分ける（verify だけは
// ワークフローが参照するため固定名にする）
const RUN_TMP = `.build/run-${process.pid}`;
const FILE_LIMIT = Number(process.env.FILE_LIMIT ?? 20000);
const MEMBERS_PER_PAGE = 200;
const RECENT_PER_PAGE = 50;
/** 本体ページの逆引き表示上限（src/lib/content.ts の REVERSE_DIRECT_LIMIT と一致させる） */
const REVERSE_LIMIT = 200;

const sha = (s) => createHash('sha256').update(s).digest('hex');
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

function run(cmd, cmdArgs, env = {}, opts = {}) {
  execFileSync(cmd, cmdArgs, {
    cwd: ROOT,
    stdio: opts.quiet ? 'pipe' : 'inherit',
    env: { ...process.env, ...env },
    maxBuffer: 512 * 1024 * 1024,
  });
}
const astroBin = path.join(ROOT, 'node_modules/astro/bin/astro.mjs');
function astroBuild(outDir, renderListFile) {
  const env = { STL_OUT_DIR: outDir, STL_BUILD: '1' };
  if (renderListFile) env.STL_RENDER_LIST = renderListFile;
  if (process.env.CONTENT_DIR) env.CONTENT_DIR = process.env.CONTENT_DIR;
  if (process.env.DATA_DIR) env.DATA_DIR = process.env.DATA_DIR;
  run(process.execPath, [astroBin, 'build'], env);
}

function codeVersion() {
  const parts = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else parts.push(`${path.relative(ROOT, p)}:${sha(fs.readFileSync(p))}`);
    }
  };
  walk(path.join(ROOT, 'src'));
  for (const f of ['package-lock.json', 'astro.config.mjs', 'site.config.mjs', 'scripts/build.mjs']) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) parts.push(`${f}:${sha(fs.readFileSync(p))}`);
  }
  return sha(parts.join('\n')).slice(0, 16);
}

const MEDIA_RE = /\/m\/[0-9a-f]{64}\.[a-z0-9]{2,5}/g;

function loadLedger() {
  const org = String(siteConfig.GITHUB_REPO).split('/')[0];
  const ledger = new Map();
  try {
    const parsed = parseYamlText(fs.readFileSync(path.join(DATA_DIR, 'files.yaml'), 'utf-8'), 'data/files.yaml');
    for (const raw of parsed?.files ?? []) {
      const { entry, error } = validateLedgerEntry(raw, org);
      if (!error && entry) ledger.set(entry.sha256, entry);
    }
  } catch {
    /* 台帳が無ければ空 */
  }
  return ledger;
}

function buildModel() {
  const pages = loadContent(CONTENT_DIR);
  let redirectsRaw = {};
  try {
    redirectsRaw = parseYamlText(fs.readFileSync(path.join(DATA_DIR, 'redirects.yaml'), 'utf-8'), 'data/redirects.yaml') ?? {};
  } catch {
    redirectsRaw = {};
  }
  const { resolved, errors } = resolveRedirects(new Set(pages.map((p) => p.slug)), redirectsRaw);
  if (errors.length) throw new Error(`転送表の検証に失敗:\n${errors.join('\n')}`);

  // 描画側と共有のグラフ（関連・リンク・カテゴリ・転送）
  const g = buildGraphModel(pages, redirectsRaw);
  const nameOf = (slug) => g.nameOf(slug) ?? null;

  // 履歴（最近の更新の指紋と、ページの最終更新に使う）
  const history = collectHistory({
    cwd: ROOT,
    contentDir: CONTENT_DIR,
    cacheFile: has('--check') ? undefined : path.join(CACHE_DIR, 'gitlog.json'),
  });

  // メディア解決（指紋用、描画側と共有の解決ロジック）
  let mediaByHash = {};
  try {
    mediaByHash = JSON.parse(fs.readFileSync(process.env.STL_MEDIA_MANIFEST ?? path.join(CACHE_DIR, 'media.json'), 'utf-8')).byHash ?? {};
  } catch {
    mediaByHash = {};
  }
  const ledger = loadLedger();
  const mediaResolution = (ref) => {
    const h = ref.slice(3, 67);
    const url = resolveMediaUrl(h, { ledger, manifest: { byHash: mediaByHash }, r2Base: siteConfig.R2_PUBLIC_BASE, ext: ref.slice(68) });
    return `${ref}=${url ?? 'missing'}`;
  };

  if (process.env.WIKI_REQUIRE_MEDIA === '1' && !has('--check')) {
    const missing = [];
    for (const page of pages) {
      for (const ref of new Set(page.body?.match(MEDIA_RE) ?? [])) {
        if (mediaResolution(ref).endsWith('=missing')) missing.push(`${page.slug}: ${ref}`);
      }
    }
    if (missing.length) {
      throw new Error(`公開を止めました: 参照先を解決できないメディア ${missing.length} 件\n${missing.slice(0, 25).join('\n')}`);
    }
  }

  const outputs = new Map(); // key -> { file, fp }
  const allNamesHash = sha(pages.map((p) => `${p.slug}=${String(p.data.name ?? '')}`).sort().join('\n'));
  outputs.set('static', {
    file: null,
    fp: sha(`static|${allNamesHash}|${history.head ?? ''}`),
  });

  // 最近の更新: 保持窓のコミットを行にし、古い側からチャンク化する（N-2）。
  // 新しいコミットが増えても古いチャンクの中身は変わらないが、出力先と
  // ナビゲーション（n / 総数）は総ページ数に依存する。そのため指紋には
  // 総ページ数も含める（M-1）。総数が変わると全チャンクが描画し直され、
  // 50件の境目をまたいでもページのずれや欠けが起きない。
  const recentRowSig = (c) => {
    const changes = [];
    const seen = new Set();
    for (const ch of c.changes) {
      const info = slugFromContentPath(ch.path);
      if (!info || seen.has(info.slug)) continue;
      seen.add(info.slug);
      const exists = g.bySlug.has(info.slug);
      changes.push(`${info.slug}:${ch.status}:${exists ? nameOf(info.slug) ?? '' : '削除'}`);
    }
    return `${c.hash}:${c.time}:${c.subject}:${c.author}:${c.coAuthors.join(';')}:${changes.join(',')}`;
  };
  let recentTotalChunks = 1;
  if (history.commits.length) {
    const oldestFirst = [...history.commits].reverse();
    recentTotalChunks = Math.max(1, Math.ceil(oldestFirst.length / RECENT_PER_PAGE));
    for (let i = 0; i < recentTotalChunks; i++) {
      const chunk = oldestFirst.slice(i * RECENT_PER_PAGE, (i + 1) * RECENT_PER_PAGE);
      outputs.set(`recent:${i}`, {
        file: i === recentTotalChunks - 1 ? 'recent/index.html' : `recent/p/${recentTotalChunks - i}/index.html`,
        fp: sha(`recent|${recentTotalChunks}|${chunk.map(recentRowSig).join('\n')}`),
      });
    }
  } else {
    const updatedPages = pages.filter((p) => p.data.updated);
    const base = updatedPages.map((p) => `${p.slug}:${p.data.updated}`).sort().join('\n');
    const total = Math.max(1, Math.ceil(updatedPages.length / RECENT_PER_PAGE));
    for (let i = 0; i < total; i++) {
      outputs.set(`recent:${i}`, {
        file: i === total - 1 ? 'recent/index.html' : `recent/p/${total - i}/index.html`,
        fp: sha(`recent|${total}|${base}`),
      });
    }
  }

  for (const p of pages) {
    const own = sha(JSON.stringify({ d: p.data, b: p.body }));
    // 外向き（関連＋本文リンク）: 対象の名称・存在と、転送先の名称（N-4 の 3）
    const outTargets = new Set([
      ...(g.outRel.get(p.slug) ?? []).map((r) => r.target),
      ...(g.outLinks.get(p.slug) ?? []),
    ]);
    const targetNames = [...outTargets]
      .map((t) => {
        const dest = g.redirectTo.get(t);
        return `${t}=${nameOf(t) ?? '∅'}>${dest ? `${dest}=${nameOf(dest) ?? '∅'}` : ''}`;
      })
      .sort()
      .join(',');
    // 内向き（関連のみ。描画の逆引き節と対応）＋2段辿りの (ページ, 経由) と名称（N-4 の 2）
    const inFrom = [...new Set((g.inRel.get(p.slug) ?? []).map((r) => r.from))];
    const inSig = inFrom.map((f) => `${f}=${nameOf(f) ?? ''}`).sort().join(',');
    const twoHop = [];
    for (const via of inFrom) {
      for (const r of g.inRel.get(via) ?? []) {
        if (r.from === p.slug || r.from === via || inFrom.includes(r.from)) continue;
        twoHop.push(`${r.from}=${nameOf(r.from) ?? ''}@${via}`);
      }
    }
    const twoHopSig = [...new Set(twoHop)].sort().join(',');
    const catNames = [...asList(p.data.categories), ...asList(p.data.parents)]
      .map((c) => `${c}=${nameOf(String(c)) ?? ''}`)
      .join(',');
    // カテゴリとして描画される場合の依存（N-4 の 1）: 直接の所属（名称・種別）、
    // 子カテゴリ、全件数。カテゴリでないページでも同じ形で含める（安全側）。
    const direct = g.directMembers.get(p.slug) ?? [];
    const directSig = direct
      .map((x) => `${x.slug}=${String(x.data.name ?? '')}@${x.collection}`)
      .sort()
      .join(',');
    const childrenSig = (g.catChildren.get(p.slug) ?? [])
      .map((s) => `${s}=${nameOf(s) ?? ''}`)
      .sort()
      .join(',');
    const allCount = g.allMembers(p.slug).length;
    const fileHist = p.path ? history.files[p.path] : undefined;
    const updated = fileHist ? `${fileHist.hash}` : String(p.data.updated ?? '');
    const mediaRefs = [...new Set(p.body?.match(MEDIA_RE) ?? [])]
      .map(mediaResolution)
      .sort()
      .join(',');
    outputs.set(`page:${p.slug}`, {
      file: `${p.slug}/index.html`,
      fp: sha([own, targetNames, inSig, twoHopSig, catNames, directSig, childrenSig, String(allCount), updated, mediaRefs].join('|')),
    });

    // 参照元の一覧: 実物の Special:WhatLinksHere と同じく全ページ分を
    // 生成する（参照元が0件でも1ページ目は作る。描画側 backlinkpaths と
    // 対象を一致させること）。上限ごとにページ分けし、ページごとに指紋を持つ。
    {
      const totalPages = Math.max(1, Math.ceil(inFrom.length / REVERSE_LIMIT));
      for (let n = 1; n <= totalPages; n++) {
        const slice = inFrom.slice((n - 1) * REVERSE_LIMIT, n * REVERSE_LIMIT);
        const sliceSig = slice.map((f) => `${f}=${nameOf(f) ?? ''}`).join(',');
        outputs.set(`backlinks:${p.slug}:${n}`, {
          file: n === 1 ? `${p.slug}/backlinks/index.html` : `${p.slug}/backlinks/${n}/index.html`,
          // 対象ページ自身の名称も本文（「〜にリンクしています」）に出るため指紋に含める
          fp: sha(`backlinks|${nameOf(p.slug) ?? ''}|${sliceSig}|${n === 1 ? twoHopSig : ''}|${totalPages}`),
        });
      }
    }

    if (g.isCategory(p.slug)) {
      // 並べ替えは描画側と共有の sortByName（cleanText 後の名称）を使う。
      // 指紋側だけ生の名称で並べると、Cf 文字を含む名称で区切りがずれる（M-7）
      const directSorted = sortByName(direct);
      const dPages = Math.max(1, Math.ceil(directSorted.length / MEMBERS_PER_PAGE));
      for (let n = 2; n <= dPages; n++) {
        const slice = directSorted.slice((n - 1) * MEMBERS_PER_PAGE, n * MEMBERS_PER_PAGE);
        outputs.set(`catpage:${p.slug}:${n}`, {
          file: `${p.slug}/p/${n}/index.html`,
          fp: sha(`catpage|${slice.map((x) => `${x.slug}=${pageDisplayName(x)}`).join(',')}|${dPages}`),
        });
      }
      const all = g.allMembers(p.slug);
      const aPages = Math.max(1, Math.ceil(all.length / MEMBERS_PER_PAGE));
      for (let n = 1; n <= aPages; n++) {
        const slice = all.slice((n - 1) * MEMBERS_PER_PAGE, n * MEMBERS_PER_PAGE);
        outputs.set(`catall:${p.slug}:${n}`, {
          file: n === 1 ? `${p.slug}/all/index.html` : `${p.slug}/all/${n}/index.html`,
          fp: sha(`catall|${slice.map((x) => `${x.slug}=${pageDisplayName(x)}`).join(',')}|${aPages}`),
        });
      }
    }
  }
  // 配布物一覧（/project/）: 全件を1ページに並べず、上限ごとにページ分け
  // する（描画側 src/lib/projectlist.ts と同じ並び・上限）。
  // 1ページ目は静的ページとしても常に期待されるが、指紋で追跡し、
  // ページ数が減ったときの残骸除去と状態変更の伝播を効かせる
  {
    const projects = pages.filter((p) => p.collection === 'project');
    const totalPages = Math.max(1, Math.ceil(projects.length / MEMBERS_PER_PAGE));
    for (let n = 1; n <= totalPages; n++) {
      const slice = projects.slice((n - 1) * MEMBERS_PER_PAGE, n * MEMBERS_PER_PAGE);
      const sliceSig = slice
        .map((x) => `${x.slug}=${pageDisplayName(x)}=${String(x.data.status ?? '')}`)
        .join(',');
      outputs.set(`projlist:${n}`, {
        file: n === 1 ? 'project/index.html' : `project/p/${n}/index.html`,
        fp: sha(`projlist|${sliceSig}|${totalPages}`),
      });
    }
  }
  return { pages, outputs, resolved };
}

/**
 * 転送の作成日時。取れなければ null。
 * 毎ビルド git blame する代わりに、転送表を触ったコミットだけから
 * 項目ごとの初出を求める（M-8、gitlog-core の collectRedirectTimes）。
 */
function redirectTimes() {
  const file = path.join(DATA_DIR, 'redirects.yaml');
  if (!fs.existsSync(file)) return null;
  try {
    return collectRedirectTimes({
      cwd: ROOT,
      file,
      cacheFile: has('--check') ? undefined : path.join(CACHE_DIR, 'redirect-times.json'),
    });
  } catch {
    return null;
  }
}

function writeSiteExtras(distDir, resolved) {
  fs.writeFileSync(path.join(distDir, '_headers'), siteHeaders());
  // _redirects は新しい改名を優先する（N-23）。作成日時は転送表の履歴から取る
  const times = redirectTimes();
  const entries = [...resolved.entries()];
  if (times) {
    entries.sort((a, b) => (times.get(b[0]) ?? 0) - (times.get(a[0]) ?? 0));
  }
  const lines = entries.slice(0, 1800).map(([from, to]) => `/${from}/ /${to}/ 301`);
  fs.writeFileSync(path.join(distDir, '_redirects'), lines.join('\n') + (lines.length ? '\n' : ''));
}

function countFiles(dir) {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else n++;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return n;
}

function fileHashForCompare(rel, buf) {
  // manifest.json は生成日時を含むため、その項目だけ落として比べる
  if (rel === 'manifest.json') {
    try {
      const j = JSON.parse(buf.toString('utf-8'));
      delete j.generatedAt;
      return sha(JSON.stringify(j));
    } catch {
      /* そのまま比べる */
    }
  }
  return sha(buf);
}

function compareDirs(a, b) {
  const diffs = [];
  const collect = (dir, base, out) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      const rel = path.relative(base, p);
      if (e.isDirectory()) collect(p, base, out);
      else out.set(rel, fileHashForCompare(rel, fs.readFileSync(p)));
    }
  };
  const ma = new Map();
  const mb = new Map();
  if (fs.existsSync(a)) collect(a, a, ma);
  if (fs.existsSync(b)) collect(b, b, mb);
  for (const [rel, h] of ma) {
    if (!mb.has(rel)) diffs.push(`only in verify build: ${rel}`);
    else if (mb.get(rel) !== h) diffs.push(`content differs: ${rel}`);
  }
  for (const rel of mb.keys()) if (!ma.has(rel)) diffs.push(`missing in verify build: ${rel}`);
  return diffs;
}

function bundleMedia(dir) {
  run(process.execPath, [path.join(ROOT, 'scripts/media-manifest.mjs'), '--bundle', dir]);
}

async function main() {
  const check = has('--check');
  const forceFull = has('--full');
  const verifyAgainst = argVal('--verify-against');

  if (process.env.WIKI_REQUIRE_MEDIA === '1' && has('--skip-media') && !check) {
    throw new Error('本番用のビルドはメディア台帳検査を省略できません');
  }
  if (!has('--skip-media') && !check) {
    try {
      run(process.execPath, [path.join(ROOT, 'scripts/media-manifest.mjs')], {}, { quiet: true });
    } catch (e) {
      // CI では台帳の失敗を握りつぶさない（B-11）
      if (process.env.CI || process.env.WIKI_REQUIRE_MEDIA === '1') throw new Error('メディア台帳の生成に失敗しました');
      console.warn('[build] メディア台帳の生成に失敗（既存の台帳かプレースホルダで続行）');
    }
  }

  const { outputs, resolved } = buildModel();
  const cv = codeVersion();
  const configFp = sha(JSON.stringify(siteConfig)).slice(0, 16);

  if (verifyAgainst) {
    const tmp = path.join(ROOT, '.build/verify');
    fs.rmSync(tmp, { recursive: true, force: true });
    astroBuild('.build/verify');
    writeSiteExtras(tmp, resolved);
    if (process.env.WIKI_BUNDLE_MEDIA === '1') bundleMedia(tmp);
    prepareDeploy(tmp, siteConfig.DEPLOY_TARGET);
    const diffs = compareDirs(tmp, path.resolve(ROOT, verifyAgainst));
    // 検索の出力も照合する（N-5: 置き換え後に索引が古いまま残らないように）
    const verifySearch = path.join(ROOT, '.build/verify-search');
    fs.rmSync(verifySearch, { recursive: true, force: true });
    run(process.execPath, [path.join(ROOT, 'scripts/build-index.mjs'), '--dist', '.build/verify', '--out', '.build/verify-search']);
    if (fs.existsSync(SEARCH_OUT)) {
      diffs.push(...compareDirs(verifySearch, SEARCH_OUT).map((d) => `search: ${d}`));
    }
    if (diffs.length) {
      console.error(`[verify] 差分ビルドと全ビルドに不一致が ${diffs.length} 件:\n${diffs.slice(0, 50).join('\n')}`);
      process.exit(2);
    }
    console.log('[verify] 差分ビルドと全ビルドは一致');
    return;
  }

  if (check) {
    const tmp = path.join(ROOT, RUN_TMP, 'check');
    fs.rmSync(tmp, { recursive: true, force: true });
    astroBuild(`${RUN_TMP}/check`);
    run(process.execPath, [path.join(ROOT, 'scripts/build-index.mjs'), '--dist', `${RUN_TMP}/check`, '--out', `${RUN_TMP}/check-search`]);
    let cached = null;
    try {
      cached = JSON.parse(fs.readFileSync(FP_FILE, 'utf-8'));
    } catch {
      /* なし */
    }
    if (cached) {
      const changed = [...outputs].filter(([k, v]) => cached.outputs?.[k] !== v.fp).map(([k]) => k);
      console.log(`[check] 検証ビルド成功。現在の指紋との差分: ${changed.length} 件`);
    } else {
      console.log('[check] 検証ビルド成功（指紋キャッシュなし）');
    }
    fs.rmSync(path.join(ROOT, RUN_TMP), { recursive: true, force: true });
    return;
  }

  let cached = null;
  try {
    cached = JSON.parse(fs.readFileSync(FP_FILE, 'utf-8'));
  } catch {
    cached = null;
  }
  const fullNeeded = forceFull || !cached || cached.codeVersion !== cv || cached.config !== configFp || !fs.existsSync(DIST);

  if (fullNeeded) {
    console.log('[build] 全ビルド');
    const tmp = path.join(ROOT, RUN_TMP, 'full');
    fs.rmSync(tmp, { recursive: true, force: true });
    astroBuild(`${RUN_TMP}/full`);
    fs.rmSync(DIST, { recursive: true, force: true });
    // DIST が別ファイルシステムでも動くよう rename でなく複写にする
    fs.cpSync(tmp, DIST, { recursive: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  } else {
    const changed = [...outputs].filter(([k, v]) => cached.outputs[k] !== v.fp).map(([k]) => k);
    const deleted = Object.keys(cached.outputs).filter((k) => !outputs.has(k));
    if (changed.length || deleted.length) {
      console.log(`[build] 差分ビルド: 変更 ${changed.length} 件、削除 ${deleted.length} 件`);
      const listFile = path.join(CACHE_DIR, 'render-list.json');
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(listFile, JSON.stringify(changed));
      const tmp = path.join(ROOT, RUN_TMP, 'partial');
      fs.rmSync(tmp, { recursive: true, force: true });
      astroBuild(`${RUN_TMP}/partial`, listFile);
      fs.cpSync(tmp, DIST, { recursive: true, force: true });
      fs.rmSync(tmp, { recursive: true, force: true });
    } else {
      console.log('[build] 変更なし');
    }
    // 期待されない HTML を除去する（改名・削除の残骸）
    const expected = new Set([...outputs.values()].map((o) => o.file).filter(Boolean));
    expected.add('index.html');
    expected.add('404.html');
    expected.add('search/index.html');
    expected.add('category/index.html');
    expected.add('project/index.html');
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === '_astro' || e.name === 'assets') continue;
          walk(p);
        } else if (e.name.endsWith('.html')) {
          const rel = path.relative(DIST, p);
          if (!expected.has(rel)) {
            fs.rmSync(p);
            console.log(`[build] 残骸を除去: ${rel}`);
          }
        }
      }
    };
    walk(DIST);
  }

  writeSiteExtras(DIST, resolved);
  if (process.env.WIKI_BUNDLE_MEDIA === '1') bundleMedia(DIST);
  prepareDeploy(DIST, siteConfig.DEPLOY_TARGET);

  if (!has('--skip-index')) {
    run(process.execPath, [path.join(ROOT, 'scripts/build-index.mjs'), '--dist', path.relative(ROOT, DIST), '--out', path.relative(ROOT, SEARCH_OUT)]);
  }

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(
    FP_FILE,
    JSON.stringify({
      codeVersion: cv,
      config: configFp,
      outputs: Object.fromEntries([...outputs].map(([k, v]) => [k, v.fp])),
    }),
  );

  const files = countFiles(DIST);
  console.log(`[build] 完了: dist ${files} ファイル`);
  if (files > FILE_LIMIT * 0.8) {
    console.warn(`[build] 警告: ファイル数が上限 ${FILE_LIMIT} の80%を超えています（${files}）`);
  }
  // 検索出力（別プロジェクト）も同じ上限で監視する（REVIEW4-WIKI 3章）
  if (fs.existsSync(SEARCH_OUT)) {
    const searchFiles = countFiles(SEARCH_OUT);
    console.log(`[build] 検索出力: ${searchFiles} ファイル`);
    if (searchFiles > FILE_LIMIT * 0.8) {
      console.warn(`[build] 警告: 検索出力のファイル数が上限 ${FILE_LIMIT} の80%を超えています（${searchFiles}）`);
    }
  }
}

main().catch((e) => {
  console.error(`[build] 失敗: ${e.message}`);
  process.exit(1);
});
