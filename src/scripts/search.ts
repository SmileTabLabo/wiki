// 全文検索ページ（W-18）。転置索引のシャードを取得し、
// AND + tf-idf で並べる。結果表示は MediaWiki の Special:Search の構成に合わせる（7章）:
// 件数の行（数字は太字）、offset/limit のページ送り（上と下）、
// li.mw-search-result（見出し / 抜粋 / データ行）。
// DOM は createElement と textContent だけで組み立てる。
import { tokenize } from '../lib/tokenize.js';
import { fnv1a, shardOf, scoreResults, scoreResultsOr, capTerms } from '../lib/search-core.js';

const origin = document.querySelector('meta[name="stl-search-origin"]')?.getAttribute('content') ?? '';
const siteBase = document.querySelector('meta[name="stl-site-base"]')?.getAttribute('content') ?? '/';
const form = document.getElementById('fulltext-form') as HTMLFormElement | null;
const input = document.getElementById('fulltext-input') as HTMLInputElement | null;
const results = document.getElementById('search-results');
const status = document.getElementById('search-status');
const info = document.getElementById('search-info');
const pagerTop = document.getElementById('search-pager-top');
const pagerBottom = document.getElementById('search-pager-bottom');
const LIMIT_CHOICES = [20, 50, 100, 250, 500];
/** d/ の1件: [名前, 抜粋, 種別, バイト数, 最終更新ISO]（形式は docs/read-model.md） */
type DocEntry = [string, string, string?, number?, string?];

const sizeFmt = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} バイト`;
  if (bytes < 1024 * 1024) return `${Math.round((bytes / 1024) * 10) / 10} キロバイト`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} メガバイト`;
};

const dateTimeFmt = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** ISO日時 → 「2026年8月18日 (火) 11:43」 */
function searchDateText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = dateTimeFmt.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}年${get('month')}月${get('day')}日 (${get('weekday')}) ${get('hour')}:${get('minute')}`;
}

interface Manifest {
  hash: string;
  docCount: number;
  termShards: number;
  docShards: number;
  stopTerms?: string[];
  membershipShards?: number;
  clippedTerms?: string[];
  stopTopK?: number;
}

type Dictionary = Record<string, unknown>;
function isRecord(value: unknown): value is Dictionary {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

let manifestPromise: Promise<Manifest> | null = null;
let generation = 0;
const fileCache = new Map<string, Promise<Dictionary>>();
function loadJson(path: string, hash: string): Promise<Dictionary> {
  const url = `${origin}/${path}${hash ? `?h=${encodeURIComponent(hash)}` : ''}`;
  const cached = fileCache.get(url);
  if (cached) return cached;
  const request = fetch(url, { cache: 'no-cache' }).then(async (response) => {
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    const data: unknown = await response.json();
    if (!isRecord(data)) throw new Error(`Invalid index: ${path}`);
    return data;
  });
  // 長い検索セッションでも取得済みの全シャードをメモリに残さない。
  if (fileCache.size >= 128) fileCache.delete(fileCache.keys().next().value!);
  fileCache.set(url, request);
  void request.catch(() => {
    if (fileCache.get(url) === request) fileCache.delete(url);
  });
  return request;
}

function loadManifest(): Promise<Manifest> {
  if (!manifestPromise) {
    manifestPromise = loadJson('manifest.json', '').then((data) => {
      const m = data as unknown as Manifest;
      if (typeof m.hash !== 'string' || !m.hash ||
          !Number.isSafeInteger(m.docCount) || m.docCount < 0 ||
          ![m.termShards, m.docShards].every((n) => Number.isSafeInteger(n) && n > 0)) {
        throw new Error('Invalid manifest');
      }
      return m;
    });
  }
  return manifestPromise;
}

// 結果が多いときにも同時に取得するファイル数を制限する。
async function eachLimit<T>(items: T[], action: (item: T) => Promise<void>) {
  let index = 0;
  const current = generation;
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, async () => {
    while (current === generation && index < items.length) await action(items[index++]);
  }));
}

async function loadShard(path: string, hash: string, mergeTerms: boolean): Promise<Dictionary> {
  const head = await loadJson(path, hash);
  if (typeof head.split !== 'number') return head;
  if (!Number.isSafeInteger(head.split) || head.split < 1) throw new Error('Invalid split');
  const base = path.replace(/\.json$/, '');
  const merged: Dictionary = Object.create(null);
  await eachLimit(Array.from({ length: head.split }, (_, i) => i), async (i) => {
    const part = await loadJson(`${base}.${i}.json`, hash);
    for (const [key, value] of Object.entries(part)) {
      if (mergeTerms) {
        if (!isRecord(value)) throw new Error('Invalid postings');
        Object.assign((merged[key] ??= Object.create(null)) as Dictionary, value);
      } else {
        merged[key] = value;
      }
    }
  });
  return merged;
}

async function postingsFor(term: string, manifest: Manifest, common: boolean) {
  const path = common ? `x/${fnv1a(term).toString(16)}.json`
    : `t/${shardOf(term, manifest.termShards)}.json`;
  const shard = await loadShard(path, manifest.hash, true);
  if (!Object.hasOwn(shard, term) && !common) return { term, postings: Object.create(null) };
  const map = shard[term];
  if (!isRecord(map)) throw new Error('Missing postings');
  return { term, postings: Object.assign(Object.create(null), map) as Record<string, number> };
}

// 通常語の AND 候補に対してのみ、頻出語のビットを検査する。x/ の上位 K 件
// から漏れた文書も正しく判定でき、全件の本文や全頻出語の転置リストは不要。
async function filterCommon(
  ranked: { slug: string; score: number }[], terms: string[], m: Manifest,
) {
  if (!ranked.length || !terms.length) return ranked;
  const count = m.membershipShards;
  if (!count || !Number.isSafeInteger(count) || count < 1) {
    // 古い索引との混在時は K 件だけで AND を推測しない。
    throw new Error('Missing membership index');
  }
  const indices = terms.map((term) => m.stopTerms!.indexOf(term));
  const groups = new Map<number, string[]>();
  for (const { slug } of ranked) {
    const n = shardOf(slug, count);
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n)!.push(slug);
  }
  const keep = new Set<string>();
  await eachLimit([...groups], async ([n, slugs]) => {
    const rows = await loadShard(`m/${n}.json`, m.hash, false);
    for (const slug of slugs) {
      const row = rows[slug];
      if (typeof row !== 'string') throw new Error('Missing membership');
      const bits = atob(row);
      if (bits.length !== Math.ceil(m.stopTerms!.length / 8)) throw new Error('Invalid membership');
      if (indices.every((i) => bits.charCodeAt(i >> 3) & (1 << (i & 7)))) keep.add(slug);
    }
  });
  return ranked.filter(({ slug }) => keep.has(slug));
}

function excerptNodes(excerpt: string, tokens: string[]): Node[] {
  const nodes: Node[] = [];
  const lower = excerpt.toLowerCase();
  let i = 0;
  while (i < excerpt.length) {
    let hit = '';
    for (const t of tokens) {
      if (t && lower.startsWith(t, i) && t.length > hit.length) hit = t;
    }
    if (hit) {
      const span = document.createElement('span');
      span.className = 'searchmatch';
      span.textContent = excerpt.slice(i, i + hit.length);
      nodes.push(span);
      i += hit.length;
    } else {
      let j = i + 1;
      while (j < excerpt.length) {
        const any = tokens.some((t) => t && lower.startsWith(t, j));
        if (any) break;
        j++;
      }
      nodes.push(document.createTextNode(excerpt.slice(i, j)));
      i = j;
    }
  }
  return nodes;
}

function pageUrl(q: string, offset: number, limit: number): string {
  const url = new URL(location.href);
  url.searchParams.set('q', q);
  if (offset > 0) url.searchParams.set('offset', String(offset));
  else url.searchParams.delete('offset');
  if (limit !== LIMIT_CHOICES[0]) url.searchParams.set('limit', String(limit));
  else url.searchParams.delete('limit');
  return url.toString();
}

/**
 * ページ送り。前後は「前のページ」「次のページ」の文字リンク
 * （前は offset が 0 でないときだけ、次は結果が続くときだけ）。
 * 件数の選択は「20 件 50 件 100 件 250 件 500 件」のラジオと「実行」ボタンで、
 * 適用すると offset/limit のクエリで先頭から表示し直す。
 */
function renderPager(el: HTMLElement | null, q: string, total: number, offset: number, limit: number) {
  if (!el) return;
  el.replaceChildren();
  const link = (text: string, href: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = text;
    return a;
  };
  const nav = document.createElement('div');
  if (offset > 0) nav.appendChild(link('前のページ', pageUrl(q, Math.max(0, offset - limit), limit)));
  if (offset + limit < total) {
    if (nav.childNodes.length) nav.appendChild(document.createTextNode(' '));
    nav.appendChild(link('次のページ', pageUrl(q, offset + limit, limit)));
  }
  if (nav.childNodes.length) el.appendChild(nav);
  const limitForm = document.createElement('form');
  limitForm.className = 'search-limit-form';
  for (const n of LIMIT_CHOICES) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'limit';
    radio.value = String(n);
    if (n === limit) radio.checked = true;
    label.appendChild(radio);
    label.appendChild(document.createTextNode(` ${n} 件`));
    limitForm.appendChild(label);
    limitForm.appendChild(document.createTextNode(' '));
  }
  const go = document.createElement('button');
  go.type = 'submit';
  go.textContent = '実行';
  limitForm.appendChild(go);
  limitForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const checked = limitForm.querySelector('input[name="limit"]:checked') as HTMLInputElement | null;
    const chosen = checked ? Number(checked.value) : limit;
    location.href = pageUrl(q, 0, LIMIT_CHOICES.includes(chosen) ? chosen : limit);
  });
  el.appendChild(limitForm);
}

/** 件数の行（数字は太字）: 「**1,693** 件中の **1** 件目から **20** 件目」 */
function renderCountLine(total: number, start: number, end: number, note: string) {
  if (!status) return;
  status.replaceChildren();
  const num = (n: number) => {
    const b = document.createElement('strong');
    b.textContent = n.toLocaleString('ja-JP');
    return b;
  };
  status.appendChild(num(total));
  status.appendChild(document.createTextNode(' 件中の '));
  status.appendChild(num(start));
  if (start !== end) {
    status.appendChild(document.createTextNode(' 件目から '));
    status.appendChild(num(end));
  }
  status.appendChild(document.createTextNode(' 件目'));
  if (note) status.appendChild(document.createTextNode(note));
}

function currentLimitOffset(): { limit: number; offset: number } {
  const params = new URLSearchParams(location.search);
  const limitRaw = Number(params.get('limit'));
  const limit = LIMIT_CHOICES.includes(limitRaw) ? limitRaw : LIMIT_CHOICES[0];
  const offsetRaw = Number.parseInt(params.get('offset') ?? '0', 10);
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
  return { limit, offset };
}

function runSearch(q: string) {
  const id = ++generation;
  return renderSearch(q, id).catch(() => {
    if (id !== generation || !status) return;
    manifestPromise = null;
    fileCache.clear();
    results?.replaceChildren();
    info?.replaceChildren();
    pagerTop?.replaceChildren();
    pagerBottom?.replaceChildren();
    status.textContent = '索引を読み込めませんでした。もう一度検索するか、ページを再読み込みしてください。';
  });
}

async function renderSearch(q: string, id: number) {
  if (!results || !status) return;
  results.replaceChildren();
  if (info) info.replaceChildren();
  pagerTop?.replaceChildren();
  pagerBottom?.replaceChildren();
  if (q) {
    document.title = `「${q}」の検索結果 - SmileTabLabo Wiki`;
    // 検索語がある間は H1 も「検索結果」にする（S3-7）
    const h1 = document.getElementById('firstHeading');
    if (h1) h1.textContent = '検索結果';
  }
  status.textContent = '検索中…';
  const allTokens = [...new Set(tokenize(q))];
  if (!allTokens.length) {
    status.textContent = '検索語を入力してください。';
    return;
  }
  // 語数に上限を付け、シャードは並列に取る（N-16）
  const capped = capTerms(allTokens);
  const manifest = await loadManifest();
  if (id !== generation) return;
  const stop = new Set(manifest.stopTerms ?? []);
  const usedTokens = capped.used;
  const tokens = usedTokens.filter((term) => !stop.has(term));
  const stopTokens = usedTokens.filter((term) => stop.has(term));
  const stopOnly = !tokens.length;
  const postingsList = await Promise.all(
    (stopOnly ? stopTokens : tokens).map((term) => postingsFor(term, manifest, stopOnly)),
  );
  if (id !== generation) return;
  let ranked = scoreResults(postingsList, manifest.docCount);
  if (!stopOnly && stopTokens.length) ranked = await filterCommon(ranked, stopTokens, manifest);
  if (id !== generation) return;
  // 除外語の転置リストは語ごとに tf 上位 K 件へ絞られており、tf 分布が
  // 語ごとに違うと AND が空になりうる（R-1）。除外語だけの問い合わせで
  // AND が空なら、合計スコア（OR）で代わりに表示する
  let orFallback = false;
  if (!ranked.length && stopOnly && stopTokens.length > 1) {
    ranked = scoreResultsOr(postingsList, manifest.docCount);
    orFallback = ranked.length > 0;
  }
  if (!ranked.length) {
    // 漢字1文字だけの問い合わせは bigram 索引ではほぼ一致しない（N-16）。
    // この案内文は件数の行と同じ位置（status）に出す
    const singleCjk = usedTokens.length === 1 && usedTokens[0].length === 1;
    if (singleCjk) {
      status.textContent = '1文字では検索できません。2文字以上の言葉で検索してください。';
      return;
    }
    status.textContent = '';
    if (info) {
      const none = document.createElement('p');
      none.textContent = '問い合わせに合致する検索結果はありませんでした。';
      info.appendChild(none);
    }
    return;
  }
  const notes = [];
  if (capped.truncated) notes.push('検索語が多いため先頭の一部で検索しました');
  if (stopOnly && stopTokens.some((t) => manifest.clippedTerms?.includes(t))) {
    notes.push(`頻出語は各語の上位${manifest.stopTopK}件を検索しました`);
  }
  if (orFallback) notes.push('一部の語で一致したページを表示しています');
  const note = notes.length ? `（${notes.join('。')}）` : '';
  const { limit, offset: requestedOffset } = currentLimitOffset();
  let offset = requestedOffset;
  const total = ranked.length;
  if (offset >= total) offset = Math.floor((total - 1) / limit) * limit;
  const batch = ranked.slice(offset, offset + limit);
  const docShardsNeeded = new Map<number, string[]>();
  for (const h of batch) {
    const n = shardOf(h.slug, manifest.docShards);
    if (!docShardsNeeded.has(n)) docShardsNeeded.set(n, []);
    docShardsNeeded.get(n)!.push(h.slug);
  }
  const docs = new Map<string, DocEntry>();
  await eachLimit([...docShardsNeeded], async ([n, slugs]) => {
    const shard = await loadShard(`d/${n}.json`, manifest.hash, false);
    for (const slug of slugs) {
      const doc = shard[slug];
      if (!Array.isArray(doc) || typeof doc[0] !== 'string' || typeof doc[1] !== 'string') {
        throw new Error('Missing document');
      }
      docs.set(slug, doc as DocEntry);
    }
  });
  if (id !== generation) return;
  for (const h of batch) {
    const doc = docs.get(h.slug);
    const li = document.createElement('li');
    li.className = 'mw-search-result';
    const heading = document.createElement('div');
    heading.className = 'mw-search-result-heading';
    const a = document.createElement('a');
    a.href = `${siteBase}${h.slug}/`;
    a.textContent = doc?.[0] ?? h.slug;
    heading.appendChild(a);
    li.appendChild(heading);
    if (doc?.[1]) {
      const div = document.createElement('div');
      div.className = 'searchresult';
      for (const node of excerptNodes(doc[1], usedTokens)) div.appendChild(node);
      li.appendChild(div);
    }
    // データ行は「〈サイズ〉 – 〈日時〉」（core の FullSearchResultWidget。S3-10）
    const metaParts: string[] = [];
    if (typeof doc?.[3] === 'number') metaParts.push(sizeFmt(doc[3]));
    if (doc?.[4]) {
      const dt = searchDateText(doc[4]);
      if (dt) metaParts.push(dt);
    }
    if (metaParts.length) {
      const data = document.createElement('div');
      data.className = 'mw-search-result-data';
      data.textContent = metaParts.join(' – ');
      li.appendChild(data);
    }
    results.appendChild(li);
  }
  const start = offset + 1;
  const end = offset + batch.length;
  renderCountLine(total, start, end, note);
  renderPager(pagerTop, q, total, offset, limit);
  renderPager(pagerBottom, q, total, offset, limit);
}

if (form && input) {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    const url = new URL(location.href);
    if (q) url.searchParams.set('q', q);
    else url.searchParams.delete('q');
    // 新しい検索では先頭から表示する（limit は維持する）
    url.searchParams.delete('offset');
    history.replaceState(null, '', url);
    void runSearch(q);
  });
  const initial = new URLSearchParams(location.search).get('q');
  if (initial) {
    input.value = initial;
    void runSearch(initial);
  }
}
