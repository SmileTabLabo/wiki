// 全文検索ページ（W-18）。転置索引のシャードを取得し、
// AND + tf-idf で並べ、DOM は textContent と <mark> 分割だけで作る。
// 結果は20件ずつ表示し、「さらに表示」で doc シャードだけを追加取得する。
import { tokenize } from '../lib/tokenize.js';
import { fnv1a, shardOf, scoreResults, scoreResultsOr, capTerms } from '../lib/search-core.js';
import { collectionLabel } from '../lib/collections.js';

const origin = document.querySelector('meta[name="stl-search-origin"]')?.getAttribute('content') ?? '';
const siteBase = document.querySelector('meta[name="stl-site-base"]')?.getAttribute('content') ?? '/';
const form = document.getElementById('fulltext-form') as HTMLFormElement | null;
const input = document.getElementById('fulltext-input') as HTMLInputElement | null;
const results = document.getElementById('search-results');
const status = document.getElementById('search-status');
const more = document.getElementById('search-more');
const PAGE_SIZE = 20;
type DocEntry = [string, string, string?];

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
      const mark = document.createElement('mark');
      mark.textContent = excerpt.slice(i, i + hit.length);
      nodes.push(mark);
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

async function runSearch(q: string) {
  if (!results || !status) return;
  results.replaceChildren();
  if (more) more.replaceChildren();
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
    // 漢字1文字だけの問い合わせは bigram 索引ではほぼ一致しない（N-16）
    const singleCjk = usedTokens.length === 1 && usedTokens[0].length === 1;
    status.textContent = singleCjk
      ? '1文字では検索できません。2文字以上の言葉で検索してください。'
      : '一致するページはありません。';
    return;
  }
  const note = truncated
    ? '（検索語が多いため先頭の一部で検索しました）'
    : orFallback
      ? '（一部の語で一致したページを表示しています）'
      : '';
  let shown = 0;
  const renderBatch = async () => {
    const batch = ranked.slice(shown, shown + PAGE_SIZE);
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
      const h3 = document.createElement('h3');
      const a = document.createElement('a');
      a.href = `${siteBase}${h.slug}/`;
      a.textContent = doc?.[0] ?? h.slug;
      h3.appendChild(a);
      if (doc?.[2]) {
        const span = document.createElement('span');
        span.className = 'search-result-collection';
        span.textContent = collectionLabel(doc[2]);
        h3.appendChild(span);
      }
      li.appendChild(h3);
      if (doc?.[1]) {
        const p = document.createElement('p');
        for (const node of excerptNodes(doc[1], usedTokens)) p.appendChild(node);
        li.appendChild(p);
      }
      results.appendChild(li);
    }
    shown += batch.length;
    status.textContent = `上位 ${shown} 件を表示（全 ${ranked.length} 件）${note}`;
    if (more) {
      more.replaceChildren();
      if (shown < ranked.length) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'stl-button';
        btn.textContent = 'さらに表示';
        btn.addEventListener('click', () => void renderBatch());
        more.appendChild(btn);
      }
    }
  };
  await renderBatch();
}

if (form && input) {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    const url = new URL(location.href);
    if (q) url.searchParams.set('q', q);
    else url.searchParams.delete('q');
    history.replaceState(null, '', url);
    void runSearch(q);
  });
  const initial = new URLSearchParams(location.search).get('q');
  if (initial) {
    input.value = initial;
    void runSearch(initial);
  }
}
