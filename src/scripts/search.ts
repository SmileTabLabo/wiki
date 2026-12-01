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
}

let manifestPromise: Promise<Manifest | null> | null = null;
function loadManifest(): Promise<Manifest | null> {
  if (!manifestPromise) {
    manifestPromise = fetch(`${origin}/manifest.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return manifestPromise;
}

const fileCache = new Map<string, Promise<any>>();
function loadJson(path: string, hash: string): Promise<any> {
  let p = fileCache.get(path);
  if (!p) {
    p = fetch(`${origin}/${path}${hash ? `?h=${hash}` : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    fileCache.set(path, p);
  }
  return p;
}

/**
 * 分割シャード（{"split": N}）を結合して読む。
 * t/ は同じ語が複数パートに分かれることがあるため、語ごとに投稿を結合する
 */
async function loadShard(path: string, hash: string, mergeTerms: boolean): Promise<any> {
  const head = await loadJson(path, hash);
  if (!head || typeof head.split !== 'number') return head;
  const base = path.replace(/\.json$/, '');
  const parts = await Promise.all(
    Array.from({ length: head.split as number }, (_, i) => loadJson(`${base}.${i}.json`, hash)),
  );
  const merged: Record<string, unknown> = {};
  for (const part of parts) {
    if (!part) continue;
    for (const [k, v] of Object.entries(part as Record<string, unknown>)) {
      if (mergeTerms && merged[k] && v && typeof v === 'object' && !Array.isArray(v)) {
        Object.assign(merged[k] as Record<string, unknown>, v);
      } else {
        merged[k] = v;
      }
    }
  }
  return merged;
}

/** よく出る語の転置リストは語ごとの専用ファイル（x/）にある（M-3） */
async function loadStopPostings(term: string, hash: string): Promise<Record<string, number>> {
  const hex = fnv1a(term).toString(16);
  const head = await loadJson(`x/${hex}.json`, hash);
  if (!head) return {};
  if (typeof head.split === 'number') {
    const parts = await Promise.all(
      Array.from({ length: head.split as number }, (_, i) => loadJson(`x/${hex}.${i}.json`, hash)),
    );
    const merged: Record<string, number> = {};
    for (const part of parts) {
      if (part?.[term]) Object.assign(merged, part[term] as Record<string, number>);
    }
    return merged;
  }
  return (head[term] ?? {}) as Record<string, number>;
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

async function runSearch(q: string) {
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
  if (!manifest) {
    status.textContent = '索引を読み込めませんでした。';
    return;
  }
  // よく出る語（文書の5割超）は通常の転置リストから外し、組み合わせ検索では
  // 問い合わせからも外す（計画 R-12）。その語だけで検索された場合は、
  // 語ごとの専用ファイル（x/）から遅延取得して検索する（M-3）
  const stop = new Set(manifest.stopTerms ?? []);
  const tokens = capped.used.filter((t) => !stop.has(t));
  const stopTokens = capped.used.filter((t) => stop.has(t));
  const truncated = capped.truncated;
  let postingsList: { term: string; postings: Record<string, number> }[];
  let usedTokens: string[];
  let stopOnly = false;
  if (tokens.length) {
    postingsList = await Promise.all(
      tokens.map(async (term) => {
        const shard = await loadShard(`t/${shardOf(term, manifest.termShards)}.json`, manifest.hash, true);
        return { term, postings: (shard?.[term] ?? {}) as Record<string, number> };
      }),
    );
    usedTokens = tokens;
  } else if (stopTokens.length) {
    postingsList = await Promise.all(
      stopTokens.map(async (term) => ({ term, postings: await loadStopPostings(term, manifest.hash) })),
    );
    usedTokens = stopTokens;
    stopOnly = true;
  } else {
    status.textContent = 'ありふれた語だけでは検索できません。別の語と組み合わせて検索してください。';
    return;
  }
  let ranked = scoreResults(postingsList, manifest.docCount);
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
  const note = truncated
    ? '（検索語が多いため先頭の一部で検索しました）'
    : orFallback
      ? '（一部の語で一致したページを表示しています）'
      : '';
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
  await Promise.all(
    [...docShardsNeeded.keys()].map(async (n) => {
      const shard = await loadShard(`d/${n}.json`, manifest.hash, false);
      if (shard) for (const [slug, v] of Object.entries(shard)) docs.set(slug, v as DocEntry);
    }),
  );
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
