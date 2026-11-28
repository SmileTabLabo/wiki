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
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadContent, parseYamlText } from '../src/lib/load.js';
import { resolveRedirects } from '../src/lib/redirects.js';
import { RELATION_FIELDS } from '../src/lib/relation-fields.js';
import { collectHistory } from '../src/lib/gitlog-core.js';
import { siteConfig } from '../site.config.mjs';
import { siteHeaders } from './deploy/headers.mjs';
import { prepareDeploy } from './deploy/index.mjs';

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
const FP_FILE = path.join(CACHE_DIR, 'fingerprints.json');
// 並行実行が衝突しないよう、作業ディレクトリはプロセスごとに分ける（verify だけは
// ワークフローが参照するため固定名にする）
const RUN_TMP = `.build/run-${process.pid}`;
const FILE_LIMIT = Number(process.env.FILE_LIMIT ?? 20000);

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
  const env = { STL_OUT_DIR: outDir };
  if (renderListFile) env.STL_RENDER_LIST = renderListFile;
  if (process.env.CONTENT_DIR) env.CONTENT_DIR = process.env.CONTENT_DIR;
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

const WIKILINK_RE = /\[\[([^\[\]|\n]{1,64})(?:\|[^\[\]\n]*)?\]\]/g;
const MEDIA_RE = /\/m\/[0-9a-f]{64}\.[a-z0-9]{2,5}/g;
const CATEGORY_COLLECTIONS = new Set(['category', 'series', 'maker']);
const MEMBERS_PER_PAGE = 200;

function buildModel() {
  const pages = loadContent(CONTENT_DIR);
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  let redirectsRaw = {};
  try {
    redirectsRaw = parseYamlText(fs.readFileSync(path.join(process.env.DATA_DIR ? path.resolve(ROOT, process.env.DATA_DIR) : path.join(ROOT, 'data'), 'redirects.yaml'), 'utf-8'), 'data/redirects.yaml') ?? {};
  } catch {
    redirectsRaw = {};
  }
  const { resolved, errors } = resolveRedirects(new Set(pages.map((p) => p.slug)), redirectsRaw);
  if (errors.length) throw new Error(`転送表の検証に失敗:\n${errors.join('\n')}`);

  // 関連（in/out）
  const inRel = new Map();
  const outTargets = new Map();
  for (const p of pages) {
    const targets = new Set();
    for (const f of RELATION_FIELDS) {
      for (const v of asList(p.data[f])) {
        if (typeof v === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && v !== p.slug) targets.add(v);
      }
    }
    for (const r of asList(p.data.relations)) {
      if (r && typeof r === 'object' && typeof r.target === 'string' && r.target !== p.slug) targets.add(r.target);
    }
    const re = new RegExp(WIKILINK_RE.source, 'g');
    let m;
    while ((m = re.exec(p.body ?? '')) !== null) {
      const t = m[1].trim();
      if (t && t !== p.slug) targets.add(t);
    }
    outTargets.set(p.slug, targets);
    for (const t of targets) {
      if (!inRel.has(t)) inRel.set(t, new Set());
      inRel.get(t).add(p.slug);
    }
  }

  // カテゴリ
  const catChildren = new Map();
  const catParents = new Map();
  const directMembers = new Map();
  const pushTo = (map, k, v) => {
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(v);
  };
  for (const p of pages) {
    if (CATEGORY_COLLECTIONS.has(p.collection) || p.virtual) {
      const parents = [...new Set(asList(p.data.parents).map(String).filter((s) => s !== p.slug))];
      if (parents.length) catParents.set(p.slug, parents);
      for (const par of parents) pushTo(catChildren, par, p.slug);
    }
    for (const c of new Set(asList(p.data.categories).map(String))) {
      if (c !== p.slug) pushTo(directMembers, c, p);
    }
  }
  const walkSet = (start, map) => {
    const result = new Set();
    const stack = [...(map.get(start) ?? [])];
    while (stack.length) {
      const cur = stack.pop();
      if (result.has(cur)) continue;
      result.add(cur);
      for (const n of map.get(cur) ?? []) stack.push(n);
    }
    result.delete(start);
    return result;
  };
  const allMembers = (slug) => {
    const scope = new Set([slug, ...walkSet(slug, catChildren)]);
    const seen = new Set();
    const out = [];
    for (const s of scope) {
      for (const p of directMembers.get(s) ?? []) {
        if (p.slug === slug || seen.has(p.slug)) continue;
        seen.add(p.slug);
        out.push(p);
      }
    }
    return out.sort((a, b) => String(a.data.name ?? a.slug).localeCompare(String(b.data.name ?? b.slug), 'ja') || a.slug.localeCompare(b.slug));
  };
  const sortByName = (arr) =>
    [...arr].sort((a, b) => String(a.data.name ?? a.slug).localeCompare(String(b.data.name ?? b.slug), 'ja') || a.slug.localeCompare(b.slug));

  // 履歴
  const history = collectHistory({ cwd: ROOT, cacheFile: has('--check') ? undefined : path.join(CACHE_DIR, 'gitlog.json') });

  // メディア解決（指紋用）
  let mediaByHash = {};
  try {
    mediaByHash = JSON.parse(fs.readFileSync(process.env.STL_MEDIA_MANIFEST ?? path.join(CACHE_DIR, 'media.json'), 'utf-8')).byHash ?? {};
  } catch {
    mediaByHash = {};
  }

  const nameOf = (slug) => {
    const p = bySlug.get(slug);
    return p ? String(p.data.name ?? p.slug) : null;
  };

  const outputs = new Map(); // key -> { file, fp }
  const allNamesHash = sha(pages.map((p) => `${p.slug}=${String(p.data.name ?? '')}`).sort().join('\n'));
  outputs.set('static', {
    file: null,
    fp: sha(`static|${allNamesHash}|${history.head ?? ''}`),
  });

  const recentFp = (n) => {
    const commits = history.commits.slice((n - 1) * 50, n * 50);
    const base = commits.length
      ? commits.map((c) => `${c.hash}:${c.subject}:${c.changes.map((x) => x.path + x.status).join(',')}`).join('\n')
      : pages.filter((p) => p.data.updated).map((p) => `${p.slug}:${p.data.updated}`).sort().join('\n');
    return sha(`recent|${base}`);
  };
  const totalRecentPages = Math.max(1, Math.ceil(Math.max(history.commits.length, 1) / 50));
  for (let n = 1; n <= totalRecentPages; n++) {
    outputs.set(`recent:${n}`, {
      file: n === 1 ? 'recent/index.html' : `recent/p/${n}/index.html`,
      fp: recentFp(n),
    });
  }

  for (const p of pages) {
    const own = sha(JSON.stringify({ d: p.data, b: p.body }));
    const targetNames = [...(outTargets.get(p.slug) ?? [])]
      .map((t) => `${t}=${nameOf(t) ?? '∅'}`)
      .sort()
      .join(',');
    const inSig = [...(inRel.get(p.slug) ?? [])]
      .map((f) => `${f}=${nameOf(f) ?? ''}`)
      .sort()
      .join(',');
    const catNames = [...asList(p.data.categories), ...asList(p.data.parents)]
      .map((c) => `${c}=${nameOf(String(c)) ?? ''}`)
      .join(',');
    const fileHist = p.path ? history.files[p.path] : undefined;
    const updated = fileHist ? `${fileHist.hash}` : String(p.data.updated ?? '');
    const mediaRefs = [...new Set(p.body?.match(MEDIA_RE) ?? [])]
      .map((ref) => {
        const h = ref.slice(3, 67);
        const e = mediaByHash[h];
        return `${ref}=${e ? `${e.repo}@${e.commit}` : 'missing'}`;
      })
      .sort()
      .join(',');
    outputs.set(`page:${p.slug}`, {
      file: `${p.slug}/index.html`,
      fp: sha([own, targetNames, inSig, catNames, updated, mediaRefs].join('|')),
    });

    const isCat = CATEGORY_COLLECTIONS.has(p.collection) || p.virtual || catChildren.has(p.slug) || catParents.has(p.slug);
    if (isCat) {
      const direct = sortByName(directMembers.get(p.slug) ?? []);
      const dPages = Math.max(1, Math.ceil(direct.length / MEMBERS_PER_PAGE));
      for (let n = 2; n <= dPages; n++) {
        const slice = direct.slice((n - 1) * MEMBERS_PER_PAGE, n * MEMBERS_PER_PAGE);
        outputs.set(`catpage:${p.slug}:${n}`, {
          file: `${p.slug}/p/${n}/index.html`,
          fp: sha(`catpage|${slice.map((x) => `${x.slug}=${String(x.data.name ?? '')}`).join(',')}|${dPages}`),
        });
      }
      const all = allMembers(p.slug);
      const aPages = Math.max(1, Math.ceil(all.length / MEMBERS_PER_PAGE));
      for (let n = 1; n <= aPages; n++) {
        const slice = all.slice((n - 1) * MEMBERS_PER_PAGE, n * MEMBERS_PER_PAGE);
        outputs.set(`catall:${p.slug}:${n}`, {
          file: n === 1 ? `${p.slug}/all/index.html` : `${p.slug}/all/${n}/index.html`,
          fp: sha(`catall|${slice.map((x) => `${x.slug}=${String(x.data.name ?? '')}`).join(',')}|${aPages}`),
        });
      }
    }
  }
  return { pages, outputs, resolved };
}

function writeSiteExtras(distDir, resolved) {
  fs.writeFileSync(path.join(distDir, '_headers'), siteHeaders());
  const lines = [];
  let count = 0;
  for (const [from, to] of resolved) {
    if (count >= 1800) break;
    lines.push(`/${from}/ /${to}/ 301`);
    count++;
  }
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

function compareDirs(a, b) {
  const diffs = [];
  const collect = (dir, base, out) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      const rel = path.relative(base, p);
      if (e.isDirectory()) collect(p, base, out);
      else out.set(rel, sha(fs.readFileSync(p)));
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

async function main() {
  const check = has('--check');
  const forceFull = has('--full');
  const verifyAgainst = argVal('--verify-against');

  if (!has('--skip-media') && !check) {
    try {
      run(process.execPath, [path.join(ROOT, 'scripts/media-manifest.mjs')], {}, { quiet: true });
    } catch {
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
    prepareDeploy(tmp, siteConfig.DEPLOY_TARGET);
    const diffs = compareDirs(tmp, path.resolve(ROOT, verifyAgainst));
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
}

main().catch((e) => {
  console.error(`[build] 失敗: ${e.message}`);
  process.exit(1);
});
