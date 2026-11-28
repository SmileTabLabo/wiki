/**
 * 読みモデルと検索索引の生成（W-17 / W-18）。
 * 出力先 out/search/ に、検索プロジェクトへそのまま載せられる形で出す。
 * 形式の正本は docs/read-model.md。
 *
 * 使い方: node scripts/build-index.mjs [--dist dist] [--out out/search]
 * 全文のテキストは原則としてビルド済み HTML（dist）から取る。
 * dist が無いページは frontmatter と本文からのフォールバックで作る。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadContent, parseYamlText } from '../src/lib/load.js';
import { resolveRedirects } from '../src/lib/redirects.js';
import { normalizeText, shardKey } from '../src/lib/normalize.js';
import { termFrequencies } from '../src/lib/tokenize.js';
import { fnv1a, planShardCount, shardOf } from '../src/lib/search-core.js';
import { RELATION_FIELDS } from '../src/lib/relation-fields.js';
import { searchHeaders } from './deploy/headers.mjs';

const args = process.argv.slice(2);
function argVal(name, def) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}
const ROOT = process.cwd();
const DIST = path.resolve(ROOT, argVal('--dist', 'dist'));
const OUT = path.resolve(ROOT, argVal('--out', 'out/search'));
const CONTENT_DIR = process.env.CONTENT_DIR ? path.resolve(ROOT, process.env.CONTENT_DIR) : path.join(ROOT, 'content');

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function gitText(args2) {
  try {
    return execFileSync('git', args2, { cwd: ROOT, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return '';
  }
}

function htmlToText(html) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const WIKILINK_RE = /\[\[([^\[\]|\n]{1,64})(?:\|[^\[\]\n]*)?\]\]/g;
const CATEGORY_COLLECTIONS = new Set(['category', 'series', 'maker']);

function main() {
  const pages = loadContent(CONTENT_DIR);
  const real = pages.filter((p) => !p.virtual);
  const bySlug = new Map(pages.map((p) => [p.slug, p]));

  // git 情報（HEAD と blob oid）
  const head = gitText(['rev-parse', 'HEAD']).trim();
  const oidByPath = new Map();
  for (const line of gitText(['ls-tree', '-r', 'HEAD', '--', 'content/']).split('\n')) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m) oidByPath.set(m[2], m[1]);
  }

  const files = new Map(); // relpath -> string
  const put = (rel, obj) => files.set(rel, typeof obj === 'string' ? obj : JSON.stringify(obj));

  // ---- s/: 構造化候補 ----
  const sShards = new Map();
  for (const p of real) {
    const d = p.data;
    const entry = [
      p.slug,
      String(d.name ?? p.slug),
      d.model ? String(d.model) : '',
      asList(d.aliases).map(String),
      asList(d.marking).map(String),
      asList(d.categories).map(String),
      p.collection,
    ];
    const keys = new Set();
    for (const v of [entry[1], entry[2], ...entry[3], ...entry[4]]) {
      const n = normalizeText(v);
      if (n) keys.add(shardKey(n));
    }
    for (const k of keys) {
      if (!sShards.has(k)) sShards.set(k, new Map());
      sShards.get(k).set(p.slug, entry);
    }
  }
  for (const [k, m] of sShards) put(`s/${k}.json`, [...m.values()]);

  // ---- names/: 正規化した名称 → slug ----
  const nameShards = new Map();
  for (const p of real) {
    const d = p.data;
    for (const v of [d.name, d.model, ...asList(d.aliases), ...asList(d.marking)]) {
      if (v == null || v === '') continue;
      const n = normalizeText(String(v));
      if (!n) continue;
      const k = shardKey(n);
      if (!nameShards.has(k)) nameShards.set(k, {});
      if (!(n in nameShards.get(k))) nameShards.get(k)[n] = p.slug;
    }
  }
  for (const [k, obj] of nameShards) put(`names/${k}.json`, obj);

  // ---- idx/<collection>/<shard>.json: 読みモデル ----
  const idxShards = new Map();
  for (const p of real) {
    const rel = `idx/${p.collection}/${shardKey(normalizeText(String(p.data.name ?? p.slug)))}.json`;
    if (!idxShards.has(rel)) idxShards.set(rel, []);
    idxShards.get(rel).push({
      slug: p.slug,
      name: String(p.data.name ?? p.slug),
      path: p.path,
      oid: oidByPath.get(p.path) ?? null,
    });
  }
  for (const [rel, arr] of idxShards) put(rel, arr);

  // ---- catgraph.json ----
  const catChildren = new Map();
  const catParents = new Map();
  const directMembers = new Map();
  const pushTo = (map, k, v) => {
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(v);
  };
  for (const p of pages) {
    if (CATEGORY_COLLECTIONS.has(p.collection) || p.virtual) {
      const parents = asList(p.data.parents).map(String).filter((s) => s !== p.slug);
      if (parents.length) catParents.set(p.slug, [...new Set(parents)]);
      for (const par of new Set(parents)) pushTo(catChildren, par, p.slug);
    }
    for (const c of new Set(asList(p.data.categories).map(String))) {
      if (c !== p.slug) pushTo(directMembers, c, p.slug);
    }
  }
  const categories = {};
  for (const p of pages) {
    if (CATEGORY_COLLECTIONS.has(p.collection) || p.virtual) {
      categories[p.slug] = {
        name: String(p.data.name ?? p.slug),
        collection: p.collection,
        parents: catParents.get(p.slug) ?? [],
        children: catChildren.get(p.slug) ?? [],
      };
    }
  }
  put('catgraph.json', {
    categories,
    directMembers: Object.fromEntries([...directMembers].map(([k, v]) => [k, [...new Set(v)]])),
  });

  // ---- backlinks/ ----
  const back = new Map();
  const addBack = (target, from) => {
    if (target === from) return;
    if (!back.has(target)) back.set(target, new Set());
    back.get(target).add(from);
  };
  for (const p of real) {
    for (const f of RELATION_FIELDS) {
      for (const v of asList(p.data[f])) {
        if (typeof v === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)) addBack(v, p.slug);
      }
    }
    for (const r of asList(p.data.relations)) {
      if (r && typeof r === 'object' && typeof r.target === 'string') addBack(r.target, p.slug);
    }
    const re = new RegExp(WIKILINK_RE.source, 'g');
    let m;
    while ((m = re.exec(p.body ?? '')) !== null) addBack(m[1].trim(), p.slug);
  }
  const backShards = new Map();
  for (const [target, froms] of back) {
    const k = shardKey(target);
    if (!backShards.has(k)) backShards.set(k, {});
    backShards.get(k)[target] = [...froms].sort();
  }
  for (const [k, obj] of backShards) put(`backlinks/${k}.json`, obj);

  // ---- redirects/ ----
  let redirectsRaw = {};
  try {
    redirectsRaw = parseYamlText(fs.readFileSync(path.join(process.env.DATA_DIR ? path.resolve(ROOT, process.env.DATA_DIR) : path.join(ROOT, 'data'), 'redirects.yaml'), 'utf-8'), 'data/redirects.yaml') ?? {};
  } catch {
    redirectsRaw = {};
  }
  const { resolved, errors } = resolveRedirects(new Set(pages.map((p) => p.slug)), redirectsRaw);
  if (errors.length) throw new Error(`転送表の検証に失敗:\n${errors.join('\n')}`);
  const redShards = new Map();
  for (const [from, to] of resolved) {
    const k = shardKey(from);
    if (!redShards.has(k)) redShards.set(k, {});
    redShards.get(k)[from] = to;
  }
  for (const [k, obj] of redShards) put(`redirects/${k}.json`, obj);

  // ---- t/ と d/: 全文検索 ----
  const docs = [];
  for (const p of real) {
    let text = '';
    const htmlFile = path.join(DIST, p.slug, 'index.html');
    if (fs.existsSync(htmlFile)) {
      text = htmlToText(fs.readFileSync(htmlFile, 'utf-8'));
    } else {
      const scalars = Object.values(p.data)
        .flatMap((v) => asList(v))
        .filter((v) => typeof v === 'string' || typeof v === 'number')
        .map(String)
        .join(' ');
      text = `${String(p.data.name ?? p.slug)} ${scalars} ${p.body ?? ''}`;
    }
    docs.push({ slug: p.slug, title: String(p.data.name ?? p.slug), text });
  }
  const inverted = new Map(); // term -> Map slug -> tf
  // 文書ごとの tf はテキストのハッシュでキャッシュする（W-20 の増分化）
  const tokenCacheDir = path.join(ROOT, '.cache/tokens');
  for (const doc of docs) {
    const key = sha256(doc.text).slice(0, 16);
    const cachePath = path.join(tokenCacheDir, `${doc.slug}.json`);
    let tf = null;
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
      if (cached.k === key) tf = new Map(Object.entries(cached.tf));
    } catch {
      /* キャッシュなし */
    }
    if (!tf) {
      tf = termFrequencies(doc.text);
      try {
        fs.mkdirSync(tokenCacheDir, { recursive: true });
        fs.writeFileSync(cachePath, JSON.stringify({ k: key, tf: Object.fromEntries(tf) }));
      } catch {
        /* キャッシュは書けなくてもよい */
      }
    }
    for (const [term, n] of tf) {
      if (!inverted.has(term)) inverted.set(term, new Map());
      inverted.get(term).set(doc.slug, n);
    }
  }
  let totalBytes = 0;
  const termJson = new Map();
  for (const [term, postings] of inverted) {
    const s = JSON.stringify(Object.fromEntries(postings));
    termJson.set(term, s);
    totalBytes += term.length * 2 + s.length;
  }
  const termShards = planShardCount(totalBytes);
  const tShards = new Map();
  for (const [term, s] of termJson) {
    const n = shardOf(term, termShards);
    if (!tShards.has(n)) tShards.set(n, {});
    tShards.get(n)[term] = JSON.parse(s);
  }
  for (const [n, obj] of tShards) put(`t/${n}.json`, obj);

  const docBytes = docs.reduce((a, d) => a + d.slug.length + d.title.length + 300, 0);
  const docShards = planShardCount(docBytes);
  const dShards = new Map();
  for (const doc of docs) {
    const n = shardOf(doc.slug, docShards);
    if (!dShards.has(n)) dShards.set(n, {});
    dShards.get(n)[doc.slug] = [doc.title, doc.text.slice(0, 300)];
  }
  for (const [n, obj] of dShards) put(`d/${n}.json`, obj);

  // ---- manifest と書き出し ----
  const fileHashes = {};
  for (const [rel, content] of files) fileHashes[rel] = sha256(content);
  const hash = sha256(
    Object.keys(fileHashes).sort().map((k) => `${k}:${fileHashes[k]}`).join('\n'),
  ).slice(0, 16);
  const manifest = {
    version: 1,
    sourceCommit: head || null,
    generatedAt: new Date().toISOString(),
    hash,
    docCount: docs.length,
    termShards,
    docShards,
    files: fileHashes,
  };
  files.set('manifest.json', JSON.stringify(manifest));
  files.set('_headers', searchHeaders());

  fs.rmSync(OUT, { recursive: true, force: true });
  let maxSize = 0;
  for (const [rel, content] of files) {
    const dest = path.join(OUT, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
    maxSize = Math.max(maxSize, Buffer.byteLength(content));
  }
  console.log(
    `[index] ${files.size} ファイルを生成（文書 ${docs.length} 件、語 ${inverted.size} 件、最大 ${Math.round(maxSize / 1024)} KB）-> ${path.relative(ROOT, OUT)}`,
  );
  if (typeof fnv1a !== 'function') throw new Error('search-core の読み込みに失敗');
}

try {
  main();
} catch (e) {
  console.error(`[index] 失敗: ${e.message}`);
  process.exit(1);
}
