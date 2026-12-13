/**
 * 読みモデルと検索索引の生成（W-17 / W-18）。
 * 出力先 out/search/ に、検索プロジェクトへそのまま載せられる形で出す。
 * 形式の正本は docs/read-model.md。
 *
 * 使い方: node scripts/build-index.mjs [--dist dist] [--out out/search]
 * 全文のテキストはビルド済み HTML（dist）の <article> の中だけから取る（N-6）。
 * dist が無いページは frontmatter と本文（コード範囲を除く）からのフォールバックで作る。
 * 書き出しは増分: 内容が変わったファイルだけを書き、消えたファイルは削除する（N-7）。
 * グラフの構築は描画側と共有の graph-core.js を使う（N-22）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadContent, parseYamlText } from '../src/lib/load.js';
import { resolveRedirects } from '../src/lib/redirects.js';
import { normalizeText, shardKey, registrationKeys } from '../src/lib/normalize.js';
import { termFrequencies } from '../src/lib/tokenize.js';
import { fnv1a, planShardCount, shardOf } from '../src/lib/search-core.js';
import { buildGraphModel, stripCodeSegments } from '../src/lib/graph-core.js';
import { searchHeaders } from './deploy/headers.mjs';

process.env.STL_BUILD = '1';

const args = process.argv.slice(2);
function argVal(name, def) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}
const ROOT = process.cwd();
const DIST = path.resolve(ROOT, argVal('--dist', 'dist'));
const OUT = path.resolve(ROOT, argVal('--out', 'out/search'));
const CONTENT_DIR = process.env.CONTENT_DIR ? path.resolve(ROOT, process.env.CONTENT_DIR) : path.join(ROOT, 'content');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(ROOT, process.env.DATA_DIR) : path.join(ROOT, 'data');
const CACHE_DIR = path.resolve(ROOT, process.env.STL_CACHE_DIR ?? '.cache');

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

/** ページ本文の HTML だけを取り出す（ヘッダ・メニュー・目次は索引に入れない、N-6） */
/** 開始タグの正規表現に一致する要素を、入れ子を数えて丸ごと取り除く */
function stripElement(html, startRe, tag) {
  let out = html;
  for (;;) {
    const m = startRe.exec(out);
    if (!m) return out;
    const openRe = new RegExp(`<${tag}\\b`, 'g');
    const closeRe = new RegExp(`</${tag}>`, 'g');
    let depth = 0;
    let end = -1;
    let i = m.index;
    while (i < out.length) {
      openRe.lastIndex = i;
      closeRe.lastIndex = i;
      const o = openRe.exec(out);
      const c = closeRe.exec(out);
      if (!c) break;
      if (o && o.index < c.index) {
        depth++;
        i = o.index + o[0].length;
      } else {
        depth--;
        i = c.index + c[0].length;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) return out;
    out = out.slice(0, m.index) + ' ' + out.slice(end);
  }
}

function articleText(html) {
  const m = /<article\b[^>]*>([\s\S]*?)<\/article>/.exec(html);
  let body = m ? m[1] : html;
  if (!m) {
    body = body
      .replace(/<header\b[\s\S]*?<\/header>/gi, ' ')
      .replace(/<nav\b[\s\S]*?<\/nav>/gi, ' ')
      .replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ')
      .replace(/<aside\b[\s\S]*?<\/aside>/gi, ' ');
  }
  // UI の文字と自動生成の節は索引に入れない（S3-9）: 節編集リンク、
  // カテゴリの生成部分、「逆引き」以降の自動の節を取り除く
  body = stripElement(body, /<span class="mw-editsection"/, 'span');
  body = stripElement(body, /<div class="mw-category-generated"/, 'div');
  const rev = /<h2 id="逆引き"/.exec(body);
  if (rev) {
    const wrapStart = body.lastIndexOf('<div class="mw-heading', rev.index);
    body = body.slice(0, wrapStart >= 0 && rev.index - wrapStart < 300 ? wrapStart : rev.index);
  }
  return htmlToText(body);
}

function main() {
  const pages = loadContent(CONTENT_DIR);
  const real = pages.filter((p) => !p.virtual);
  let redirectsRaw = {};
  try {
    redirectsRaw = parseYamlText(fs.readFileSync(path.join(DATA_DIR, 'redirects.yaml'), 'utf-8'), 'data/redirects.yaml') ?? {};
  } catch {
    redirectsRaw = {};
  }
  const g = buildGraphModel(pages, redirectsRaw);

  // git 情報（HEAD と blob oid）
  const head = gitText(['rev-parse', 'HEAD']).trim();
  const oidByPath = new Map();
  for (const line of gitText(['ls-tree', '-r', 'HEAD', '--', 'content/']).split('\n')) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m) oidByPath.set(m[2], m[1]);
  }
  // パスごとの最終コミット日時（検索結果のデータ行用。S3-10）。1回の走査で取る
  const lastCommitByPath = new Map();
  {
    let current = '';
    for (const line of gitText(['log', '--format=@%cI', '--name-only', '--', 'content/']).split('\n')) {
      if (line.startsWith('@')) current = line.slice(1).trim();
      else if (line && current && !lastCommitByPath.has(line)) lastCommitByPath.set(line, current);
    }
  }

  const files = new Map(); // relpath -> string
  const put = (rel, obj) => files.set(rel, typeof obj === 'string' ? obj : JSON.stringify(obj));

  // ---- s/: 構造化候補 ----
  const sShards = new Map();
  for (const p of real) {
    const d = p.data;
    const catNames = asList(d.categories).map((c) => g.nameOf(String(c)) ?? String(c));
    const entry = [
      p.slug,
      String(d.name ?? p.slug),
      d.model ? String(d.model) : '',
      asList(d.aliases).map(String),
      asList(d.marking).map(String),
      asList(d.categories).map(String),
      p.collection,
      catNames,
    ];
    const keys = new Set();
    for (const v of [entry[0], entry[1], entry[2], ...entry[3], ...entry[4], ...catNames]) {
      for (const k of registrationKeys(v)) keys.add(k);
    }
    for (const k of keys) {
      if (!sShards.has(k)) sShards.set(k, new Map());
      sShards.get(k).set(p.slug, entry);
    }
  }
  for (const [k, m] of sShards) put(`s/${k}.json`, [...m.values()]);

  // s/ は空のシャードを作らない。404 のときだけ小さなキー一覧で
  // 未登録の検索語か、配信側のファイル欠落かを区別する。
  const keys = [...sShards.keys()].sort();
  const suggestKeyShards = planShardCount(Buffer.byteLength(JSON.stringify(keys)), 8192, 1, 65536);
  const directory = Array.from({ length: suggestKeyShards }, () => []);
  for (const key of keys) directory[shardOf(key, suggestKeyShards)].push(key);
  directory.forEach((rows, n) => put(`k/${n}.json`, rows));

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

  // ---- catgraph.json（共有グラフから） ----
  const categories = {};
  for (const p of pages) {
    if (g.isCategory(p.slug)) {
      categories[p.slug] = {
        name: String(p.data.name ?? p.slug),
        collection: p.collection,
        parents: g.catParents.get(p.slug) ?? [],
        children: g.catChildren.get(p.slug) ?? [],
      };
    }
  }
  put('catgraph.json', { categories });
  // 所属一覧は別ファイルに分ける（カテゴリ数が少なくても所属は全ページ分に
  // なるため、catgraph.json が 200KB を超えてしまう、W-17）
  const memberShards = new Map();
  for (const [k, v] of g.directMembers) {
    const key = shardKey(k);
    if (!memberShards.has(key)) memberShards.set(key, {});
    memberShards.get(key)[k] = [...new Set(v.map((p) => p.slug))];
  }
  for (const [k, obj] of memberShards) put(`catmembers/${k}.json`, obj);

  // ---- backlinks/（関連＋本文リンク。リンクは描画時に集めたものと等価な
  // コード範囲を除いた抽出で得る、N-20） ----
  const back = new Map();
  const addBack = (target, from) => {
    if (target === from) return;
    if (!back.has(target)) back.set(target, new Set());
    back.get(target).add(from);
  };
  for (const p of real) {
    for (const r of g.outRel.get(p.slug) ?? []) addBack(r.target, p.slug);
    for (const t of g.outLinks.get(p.slug) ?? []) addBack(t, p.slug);
  }
  const backShards = new Map();
  for (const [target, froms] of back) {
    const k = shardKey(target);
    if (!backShards.has(k)) backShards.set(k, {});
    backShards.get(k)[target] = [...froms].sort();
  }
  for (const [k, obj] of backShards) put(`backlinks/${k}.json`, obj);

  // ---- redirects/ ----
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
      text = articleText(fs.readFileSync(htmlFile, 'utf-8'));
    } else {
      const scalars = Object.values(p.data)
        .flatMap((v) => asList(v))
        .filter((v) => typeof v === 'string' || typeof v === 'number')
        .map(String)
        .join(' ');
      text = `${String(p.data.name ?? p.slug)} ${scalars} ${stripCodeSegments(p.body ?? '')}`;
    }
    docs.push({
      slug: p.slug,
      title: String(p.data.name ?? p.slug),
      text,
      collection: p.collection,
      bytes: Buffer.byteLength(text),
      updated: p.path ? (lastCommitByPath.get(p.path) ?? '') : '',
    });
  }
  const inverted = new Map(); // term -> Map slug -> tf
  // 文書ごとの tf はテキストのハッシュでキャッシュする（W-18 の増分化）
  const tokenCacheDir = path.join(CACHE_DIR, 'tokens');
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
  // よく出る語の扱い（計画 R-12 / M-3）: 文書の5割超に出る語は通常の転置
  // リスト（t/）に入れず、語ごとの専用ファイル（x/）に分けて保持する。
  // 識別力が低く1語で巨大になるためだが、その語だけで検索された場合は
  // クライアントが x/ を遅延取得して検索できる（テンプレート共通見出し等）。
  // 基準は上限を満たすのに必要な最小限として5割にした（旧2割では
  // 一般的な語まで落ちていた）。
  // x/ に保持するのは tf の上位 STOP_TOP_K 件まで（Q-1）。除外語だけで
  // 検索された場合に表示するのは上位20件だけなので、全件の転置リストは
  // 要らない。全件を保持すると、その語を含む全ページぶんの転送量が
  // 1回の検索で発生してしまう（実測で gzip 後 1.2MB 級）。
  const STOP_TOP_K = Number(process.env.STL_STOP_TOP_K ?? 1000);
  if (!Number.isSafeInteger(STOP_TOP_K) || STOP_TOP_K < 1) throw new Error('STL_STOP_TOP_K must be positive');
  const SPLIT_LIMIT = Number(process.env.STL_SPLIT_LIMIT ?? 180 * 1024);
  const stopTerms = new Set();
  const STOP_FILE_LIMIT = Math.max(1, SPLIT_LIMIT - 1024);
  let membershipShards = 0;
  const clippedTerms = [];
  if (docs.length >= 50) {
    for (const [term, postings] of inverted) {
      if (postings.size > docs.length * 0.5) stopTerms.add(term);
    }
    // x/ は順位用の上位 K 件。混合 AND の絞り込みには K 圏外の有無も必要。
    // 1 文書につき頻出語数ぶんのビットを保持し、候補のある区画だけを引けるようにする。
    const ordered = [...stopTerms].sort();
    if (ordered.length) {
      const encodedSize = 4 * Math.ceil(ordered.length / 24);
      const bytes = docs.reduce((n, doc) => n + Buffer.byteLength(doc.slug) + encodedSize + 6, 0);
      membershipShards = planShardCount(bytes, Math.min(8192, SPLIT_LIMIT), 1, 65536);
      const buckets = new Map();
      for (const { slug } of docs) {
        const n = shardOf(slug, membershipShards);
        if (!buckets.has(n)) buckets.set(n, Object.create(null));
        const bits = Buffer.alloc(Math.ceil(ordered.length / 8));
        ordered.forEach((term, i) => {
          if (inverted.get(term).has(slug)) bits[i >> 3] |= 1 << (i & 7);
        });
        buckets.get(n)[slug] = bits.toString('base64');
      }
      for (const [n, rows] of buckets) put(`m/${n}.json`, rows);
    }
    for (const term of ordered) {
      const all = inverted.get(term);
      inverted.delete(term);
      let entries = [...all.entries()];
      if (entries.length > STOP_TOP_K) {
        clippedTerms.push(term);
        // tf 降順、同点は slug 順（バイト一致のため決定的に並べる）
        entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
        entries = entries.slice(0, STOP_TOP_K);
      }
      const postings = new Map(entries);
      const hex = fnv1a(term).toString(16);
      const whole = { [term]: Object.fromEntries(postings) };
      if (Buffer.byteLength(JSON.stringify(whole)) <= STOP_FILE_LIMIT) {
        put(`x/${hex}.json`, whole);
      } else {
        // 1語ぶんの転置リスト自体が上限を超える場合は、投稿リストを
        // 分割して書く（項目が1つだけのオブジェクトは汎用の分割では
        // 割れないため）。読み側は {"split": N} を見て結合する
        const chunks = [];
        let cur = [];
        let curSize = 0;
        for (const [slug, tf] of postings) {
          const s = slug.length + String(tf).length + 8;
          if (cur.length && curSize + s > STOP_FILE_LIMIT) {
            chunks.push(cur);
            cur = [];
            curSize = 0;
          }
          cur.push([slug, tf]);
          curSize += s;
        }
        if (cur.length) chunks.push(cur);
        chunks.forEach((entries, i) => {
          files.set(`x/${hex}.${i}.json`, JSON.stringify({ [term]: Object.fromEntries(entries) }));
        });
        files.set(`x/${hex}.json`, JSON.stringify({ split: chunks.length }));
      }
    }
  }

  let totalBytes = 0;
  for (const [term, postings] of inverted) {
    totalBytes += term.length * 2 + JSON.stringify(Object.fromEntries(postings)).length;
  }
  // 目標は小さめにする: 中頻度の語は1語で数十KBの転置リストになり、
  // ハッシュの偏りで同じシャードに重なると 200KB を超えるため（W-17/W-18）
  const termShards = planShardCount(totalBytes, 32 * 1024);
  const tShards = new Map();
  for (const [term, postings] of inverted) {
    const n = shardOf(term, termShards);
    if (!tShards.has(n)) tShards.set(n, Object.create(null));
    tShards.get(n)[term] = Object.fromEntries(postings);
  }
  // 空き番号も {} として発行する。HTTP エラーと正常な 0 件を区別する。
  for (let n = 0; n < termShards; n++) put(`t/${n}.json`, tShards.get(n) ?? {});

  const docBytes = docs.reduce((a, d) => a + d.slug.length + d.title.length + 300, 0);
  const docShards = planShardCount(docBytes);
  const dShards = new Map();
  for (const doc of docs) {
    const n = shardOf(doc.slug, docShards);
    if (!dShards.has(n)) dShards.set(n, Object.create(null));
    dShards.get(n)[doc.slug] = [doc.title, doc.text.slice(0, 300), doc.collection, doc.bytes, doc.updated];
  }
  for (const [n, obj] of dShards) put(`d/${n}.json`, obj);

  // ---- 大きいシャードの分割（W-17: 1ファイル 200KB 以下） ----
  // s/ names/ idx/ backlinks/ redirects/ catmembers/ t/ d/ のうち
  // 上限を超えるものは、本体を {"split": N} にし、中身を
  // <名前>.<番号>.json へ分ける。
  // x/ は生成時に投稿リスト自体を分割済みのため、ここでは対象にしない。
  // t/ は1語ぶんの転置リストだけで上限を超えることがある（中頻度の語が
  // 同じシャードに集まるとシャード数だけでは抑えられない）。その場合は
  // 値（投稿リスト）自体を割り、複数のパートに同じキーを出す。
  // 読み側はキーごとに値を結合する
  const splitTargets = [...files.keys()].filter((rel) => /^(s|names|idx|backlinks|redirects|catmembers|t|d|m|k)\//.test(rel));
  for (const rel of splitTargets) {
    const content = files.get(rel);
    if (Buffer.byteLength(content) <= SPLIT_LIMIT) continue;
    const data = JSON.parse(content);
    const isArr = Array.isArray(data);
    const entries = isArr ? data.map((v) => [null, v]) : Object.entries(data);
    // サイズはバイト数で見積もる（日本語は1文字3バイトになるため）
    const entrySize = (e) =>
      Buffer.byteLength(JSON.stringify(e[1])) + (e[0] ? Buffer.byteLength(JSON.stringify(e[0])) + 1 : 0) + 1;
    const parts = [];
    let cur = [];
    let curSize = 2;
    const flush = () => {
      if (cur.length) {
        parts.push(cur);
        cur = [];
        curSize = 2;
      }
    };
    for (const e of entries) {
      const s = entrySize(e);
      if (!isArr && s > SPLIT_LIMIT && e[1] && typeof e[1] === 'object' && !Array.isArray(e[1])) {
        // 1項目だけで上限を超える場合は、値のオブジェクト自体を割る
        flush();
        let sub = [];
        let subSize = 2;
        for (const inner of Object.entries(e[1])) {
          const is2 =
            Buffer.byteLength(JSON.stringify(inner[1])) + Buffer.byteLength(JSON.stringify(inner[0])) + 2;
          if (sub.length && subSize + is2 > SPLIT_LIMIT) {
            parts.push([[e[0], Object.fromEntries(sub)]]);
            sub = [];
            subSize = 2;
          }
          sub.push(inner);
          subSize += is2;
        }
        if (sub.length) parts.push([[e[0], Object.fromEntries(sub)]]);
        continue;
      }
      if (cur.length && curSize + s > SPLIT_LIMIT) flush();
      cur.push(e);
      curSize += s;
    }
    flush();
    if (parts.length < 2) continue;
    const base = rel.replace(/\.json$/, '');
    parts.forEach((part, i) => {
      const obj = isArr ? part.map((e) => e[1]) : Object.fromEntries(part);
      files.set(`${base}.${i}.json`, JSON.stringify(obj));
    });
    files.set(rel, JSON.stringify({ split: parts.length }));
  }

  // ---- manifest ----
  // クライアントが最初に取る manifest.json は小さく保ち（hash・シャード数・
  // 除外語だけ）、ファイルごとのハッシュ表は files.json に分ける（M-6）。
  // ファイル数に比例して manifest が膨らみ、ページ移動のたびに取り直す
  // 初回取得が重くなるのを防ぐ。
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
    stopTerms: [...stopTerms].sort(),
    stopTopK: STOP_TOP_K,
    membershipShards,
    suggestKeyShards,
    clippedTerms,
  };
  files.set('manifest.json', JSON.stringify(manifest));
  // キー順を固定し、生成順に依らずバイト一致させる（差分ビルドとの照合のため）
  files.set('files.json', JSON.stringify(Object.fromEntries(Object.entries(fileHashes).sort(([a], [b]) => (a < b ? -1 : 1)))));
  // files.json 自体が上限を超える場合も同じ形式で割る（1ファイル上限の
  // 例外を作らない）。分割分はハッシュ表の対象外（manifest 等と同じ）
  {
    const content = files.get('files.json');
    if (Buffer.byteLength(content) > SPLIT_LIMIT) {
      const data = JSON.parse(content);
      const parts = [];
      let cur = [];
      let curSize = 2;
      for (const e of Object.entries(data)) {
        const s = Buffer.byteLength(JSON.stringify(e[1])) + Buffer.byteLength(JSON.stringify(e[0])) + 2;
        if (cur.length && curSize + s > SPLIT_LIMIT) {
          parts.push(cur);
          cur = [];
          curSize = 2;
        }
        cur.push(e);
        curSize += s;
      }
      if (cur.length) parts.push(cur);
      if (parts.length >= 2) {
        parts.forEach((part, i) => files.set(`files.${i}.json`, JSON.stringify(Object.fromEntries(part))));
        files.set('files.json', JSON.stringify({ split: parts.length }));
      }
    }
  }
  files.set('_headers', searchHeaders());

  // ---- 増分書き出し: 変わったファイルだけ書き、消えたファイルは消す（N-7） ----
  let maxSize = 0;
  let written = 0;
  let skipped = 0;
  const existing = new Set();
  const walkExisting = (dir, base) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walkExisting(p, base);
      else existing.add(path.relative(base, p).split(path.sep).join('/'));
    }
  };
  walkExisting(OUT, OUT);
  for (const [rel, content] of files) {
    maxSize = Math.max(maxSize, Buffer.byteLength(content));
    const dest = path.join(OUT, rel);
    let same = false;
    if (existing.has(rel)) {
      try {
        same = fs.readFileSync(dest, 'utf-8') === content;
      } catch {
        same = false;
      }
    }
    if (same) {
      skipped++;
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content);
      written++;
    }
    existing.delete(rel);
  }
  for (const rel of existing) {
    fs.rmSync(path.join(OUT, rel), { force: true });
  }
  console.log(
    `[index] ${files.size} ファイル（書いた ${written}、変わらず ${skipped}、消した ${existing.size}）。文書 ${docs.length} 件、語 ${inverted.size} 件、最大 ${Math.round(maxSize / 1024)} KB -> ${path.relative(ROOT, OUT)}`,
  );
  if (typeof fnv1a !== 'function') throw new Error('search-core の読み込みに失敗');
}

try {
  main();
} catch (e) {
  console.error(`[index] 失敗: ${e.message}`);
  process.exit(1);
}
