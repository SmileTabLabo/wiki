/**
 * 全文検索の共有中核（W-18）。索引生成スクリプトと検索ページの
 * クライアントで同じハッシュ・シャード計算・スコア計算を使う。
 */

/** FNV-1a 32bit（決定的ハッシュ） */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** シャード数（2の冪）を総量から決める。1シャード約 targetBytes を狙う */
export function planShardCount(totalBytes, targetBytes = 100 * 1024, min = 64, max = 4096) {
  let n = min;
  while (n < max && totalBytes / n > targetBytes) n *= 2;
  return n;
}

export function shardOf(key, count) {
  return fnv1a(key) % count;
}

/** 問い合わせの語数の上限（N-16）。シャード取得が際限なくならないようにする */
export const MAX_QUERY_TERMS = 16;

export function capTerms(terms, max = MAX_QUERY_TERMS) {
  const list = [...terms];
  return { used: list.slice(0, max), truncated: list.length > max };
}

/**
 * AND 検索のスコア計算。
 * postingsList: [{ term, postings: { slug: tf } }]
 * 戻り値: [{ slug, score }]（スコア降順、同点は slug 順）
 */
export function scoreResults(postingsList, totalDocs) {
  if (!postingsList.length) return [];
  let candidates = null;
  const scores = new Map();
  for (const { postings } of postingsList) {
    const slugs = Object.keys(postings);
    if (candidates === null) {
      candidates = new Set(slugs);
    } else {
      for (const s of [...candidates]) {
        if (!(s in postings)) candidates.delete(s);
      }
    }
    if (!candidates || candidates.size === 0) return [];
    const df = slugs.length;
    const idf = Math.log(1 + totalDocs / Math.max(1, df));
    for (const s of candidates) {
      scores.set(s, (scores.get(s) ?? 0) + (postings[s] ?? 0) * idf);
    }
  }
  return [...(candidates ?? [])]
    .map((slug) => ({ slug, score: scores.get(slug) ?? 0 }))
    .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));
}

/**
 * OR 検索のスコア計算（合計スコアで順位付け）。
 * 除外語の転置リストは語ごとに tf 上位 K 件へ絞られるため、語ごとに
 * tf 分布が違うと AND（共通部分）が空になりうる（R-1）。その場合の
 * 代替表示として、全語の和集合を合計スコアで並べる。
 */
export function scoreResultsOr(postingsList, totalDocs) {
  const scores = new Map();
  for (const { postings } of postingsList) {
    const slugs = Object.keys(postings);
    const df = slugs.length;
    const idf = Math.log(1 + totalDocs / Math.max(1, df));
    for (const s of slugs) {
      scores.set(s, (scores.get(s) ?? 0) + (postings[s] ?? 0) * idf);
    }
  }
  return [...scores.entries()]
    .map(([slug, score]) => ({ slug, score }))
    .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));
}
