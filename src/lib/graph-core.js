/**
 * グラフ構築の共有中核（W-06 / N-22）。
 * 描画側（src/lib/graph.ts）とビルドスクリプト（scripts/build.mjs、
 * scripts/build-index.mjs）が、関連・カテゴリ・所属・並べ替えの
 * ロジックを二重に持たないよう、ここに一本化する。
 * ページは { slug, collection, data, body, virtual?, path } の素のオブジェクト。
 */
import { RELATION_FIELDS } from './relation-fields.js';
import { isValidSlug, cleanText } from './slug.js';

/** カテゴリとして扱うコレクション（W-08） */
export const CATEGORY_COLLECTIONS = new Set(['category', 'series', 'maker']);

export function isCategoryPageLike(p) {
  return CATEGORY_COLLECTIONS.has(p.collection) || !!p.virtual;
}

export function asList(v) {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

/** 表示名（Cf 除去済み）。無ければ slug */
export function pageDisplayName(p) {
  return cleanText(String(p?.data?.name ?? p?.slug ?? ''));
}

/** 名称順（日本語ロケール、同名は slug 順） */
export function compareByName(a, b) {
  return pageDisplayName(a).localeCompare(pageDisplayName(b), 'ja') || a.slug.localeCompare(b.slug);
}

export function sortByName(pages) {
  return [...pages].sort(compareByName);
}

/**
 * コード範囲を取り除く（N-20）。フェンス（``` / ~~~）とインラインコードの
 * 中身はリンク抽出・指紋・逆リンクの対象にしない。
 */
export function stripCodeSegments(body) {
  const src = String(body ?? '');
  const lines = src.split('\n');
  const kept = [];
  let fence = null; // { ch, len }
  for (const line of lines) {
    const m = /^(\s{0,3})(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[2][0] === fence.ch && m[2].length >= fence.len) fence = null;
      kept.push('');
      continue;
    }
    if (m) {
      fence = { ch: m[2][0], len: m[2].length };
      kept.push('');
      continue;
    }
    kept.push(line);
  }
  return blankInlineCode(kept.join('\n'));
}

/**
 * インラインコードを空白化する（M-4）。後方参照つき正規表現は、閉じのない
 * 長いバッククォート連なりで二乗走査になるため、1回の線形走査で対応させる。
 * CommonMark の code span の規則どおり、開いた連なりと同じ長さの次の連なりが
 * 閉じになる。閉じが無い連なりはそのまま残す。
 */
export function blankInlineCode(text) {
  const n = text.length;
  let chars = null; // 実際に空白化が必要になるまでコピーしない
  const pending = new Map(); // 連なりの長さ -> 最も古い未対応の開始位置
  let i = 0;
  while (i < n) {
    if (text[i] !== '`') {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && text[j] === '`') j++;
    const len = j - i;
    const open = pending.get(len);
    if (open !== undefined) {
      if (!chars) chars = text.split('');
      for (let k = open; k < j; k++) chars[k] = ' ';
      // 閉じた範囲の中にあった開きは無効になる
      for (const [l, s] of pending) if (s >= open) pending.delete(l);
    } else if (!pending.has(len)) {
      pending.set(len, i);
    }
    i = j;
  }
  return chars ? chars.join('') : text;
}

/** 本文中の [[ ]] の受け入れパターン（W-09 の tokenizer と同じ形） */
export const WIKILINK_RE = /\[\[([^\[\]|\n]{1,64})(?:\|[^\[\]\n]*)?\]\]/g;

/** コード範囲を除いた本文から [[slug]] の対象を抽出する（N-20） */
export function extractWikiLinkTargets(body) {
  const out = [];
  const re = new RegExp(WIKILINK_RE.source, 'g');
  const text = stripCodeSegments(body);
  let m;
  while ((m = re.exec(text)) !== null) {
    const slug = m[1].trim();
    if (slug) out.push(slug);
  }
  return out;
}

/** frontmatter から関連を抽出する（W-07）。slug 形式でない値は関連にしない */
export function extractRelationsFromData(slug, data) {
  const out = [];
  for (const field of RELATION_FIELDS) {
    for (const v of asList(data?.[field])) {
      const s = String(v);
      if (isValidSlug(s) && s !== slug) out.push({ field, target: s });
    }
  }
  for (const r of asList(data?.relations)) {
    if (r && typeof r === 'object' && typeof r.target === 'string') {
      if (isValidSlug(r.target) && r.target !== slug) {
        out.push({ field: `relations:${String(r.type ?? '')}`, target: r.target });
      }
    }
  }
  return out;
}

/** 転送の連鎖を解決する（ループは打ち切り、検証は redirects.js が担う） */
export function resolveRedirectChains(redirects) {
  const redirectTo = new Map();
  for (const from of Object.keys(redirects ?? {})) {
    const seen = new Set([from]);
    let cur = redirects[from];
    while (cur && redirects[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = redirects[cur];
    }
    if (cur && !seen.has(cur)) redirectTo.set(from, cur);
  }
  return redirectTo;
}

function pushTo(map, key, value) {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
}

/**
 * グラフ（索引）を構築する。すべての参照は Map 経由で、線形探索を持たない。
 * allMembers は名称順で返す（描画側・指紋側で同じ順序になる）。
 */
export function buildGraphModel(pages, redirects = {}) {
  const bySlug = new Map();
  for (const p of pages) bySlug.set(p.slug, p);

  const outRel = new Map();
  const inRel = new Map();
  for (const p of pages) {
    const rels = extractRelationsFromData(p.slug, p.data);
    if (rels.length) outRel.set(p.slug, rels);
    for (const r of rels) pushTo(inRel, r.target, { field: r.field, from: p.slug });
  }

  const outLinks = new Map();
  const inLinks = new Map();
  for (const p of pages) {
    const targets = [...new Set(extractWikiLinkTargets(p.body))].filter((t) => t !== p.slug);
    if (targets.length) outLinks.set(p.slug, targets);
    for (const t of targets) pushTo(inLinks, t, p.slug);
  }

  const catChildren = new Map();
  const catParents = new Map();
  for (const p of pages) {
    if (!isCategoryPageLike(p)) continue;
    const parents = [...new Set(asList(p.data.parents).map(String).filter((s) => s !== p.slug))];
    if (parents.length) catParents.set(p.slug, parents);
    for (const par of parents) pushTo(catChildren, par, p.slug);
  }

  const directMembers = new Map();
  for (const p of pages) {
    for (const c of new Set(asList(p.data.categories).map(String))) {
      if (c !== p.slug) pushTo(directMembers, c, p);
    }
  }

  const redirectTo = resolveRedirectChains(redirects);

  const ancestorsCache = new Map();
  const ancestors = (slug) => {
    const hit = ancestorsCache.get(slug);
    if (hit) return hit;
    const result = new Set();
    const stack = [...(catParents.get(slug) ?? [])];
    while (stack.length) {
      const cur = stack.pop();
      if (result.has(cur)) continue;
      result.add(cur);
      for (const par of catParents.get(cur) ?? []) stack.push(par);
    }
    result.delete(slug);
    ancestorsCache.set(slug, result);
    return result;
  };

  const descendantsCache = new Map();
  const descendants = (slug) => {
    const hit = descendantsCache.get(slug);
    if (hit) return hit;
    const result = new Set();
    const stack = [...(catChildren.get(slug) ?? [])];
    while (stack.length) {
      const cur = stack.pop();
      if (result.has(cur)) continue;
      result.add(cur);
      for (const ch of catChildren.get(cur) ?? []) stack.push(ch);
    }
    result.delete(slug);
    descendantsCache.set(slug, result);
    return result;
  };

  const allMembersCache = new Map();
  const allMembers = (slug) => {
    const hit = allMembersCache.get(slug);
    if (hit) return hit;
    const scope = new Set([slug, ...descendants(slug)]);
    const seen = new Set();
    const out = [];
    for (const s of scope) {
      for (const p of directMembers.get(s) ?? []) {
        if (p.slug === slug || seen.has(p.slug)) continue;
        seen.add(p.slug);
        out.push(p);
      }
    }
    const sorted = sortByName(out);
    allMembersCache.set(slug, sorted);
    return sorted;
  };

  const nameOf = (slug) => {
    const p = bySlug.get(slug);
    return p ? String(p.data.name ?? p.slug) : undefined;
  };

  const isCategory = (slug) => {
    const p = bySlug.get(slug);
    return !!p && (isCategoryPageLike(p) || catChildren.has(slug) || catParents.has(slug));
  };

  return {
    pages,
    bySlug,
    outRel,
    inRel,
    outLinks,
    inLinks,
    catChildren,
    catParents,
    directMembers,
    redirectTo,
    ancestors,
    descendants,
    allMembers,
    nameOf,
    isCategory,
  };
}
