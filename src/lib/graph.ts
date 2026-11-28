import { asArray, loadPages, loadRedirects, type PageEntry } from './content';
import { extractRelations, type Relation } from './relations';

/** カテゴリとして扱うコレクション（W-08）。これらと仮想カテゴリがカテゴリグラフの節になる */
export const CATEGORY_COLLECTIONS = new Set(['category', 'series', 'maker']);

export function isCategoryPage(p: PageEntry): boolean {
  return CATEGORY_COLLECTIONS.has(p.collection) || !!p.virtual;
}

export interface Graph {
  pages: PageEntry[];
  bySlug: Map<string, PageEntry>;
  outRel: Map<string, Relation[]>;
  inRel: Map<string, { field: string; from: string }[]>;
  outLinks: Map<string, string[]>;
  inLinks: Map<string, string[]>;
  catChildren: Map<string, string[]>;
  catParents: Map<string, string[]>;
  directMembers: Map<string, PageEntry[]>;
  redirectTo: Map<string, string>;
  ancestors(slug: string): Set<string>;
  descendants(slug: string): Set<string>;
  allMembers(slug: string): PageEntry[];
  pageName(slug: string): string | undefined;
}

/** 本文中の [[ ]] の受け入れパターン（W-09 の tokenizer と同じ形） */
const WIKILINK_RE = /\[\[([^\[\]|\n]{1,64})(?:\|[^\[\]\n]*)?\]\]/g;

export function extractWikiLinkTargets(body: string): string[] {
  const out: string[] = [];
  const re = new RegExp(WIKILINK_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(body ?? '')) !== null) {
    const slug = m[1].trim();
    if (slug) out.push(slug);
  }
  return out;
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
}

/**
 * 索引（グラフ）を一度だけ作る（W-06）。以降の参照はすべて Map 経由にし、
 * ページ単位の線形探索をなくす。
 */
export function buildGraph(
  pages: PageEntry[] = loadPages(),
  redirects: Record<string, string> = {},
): Graph {
  const bySlug = new Map<string, PageEntry>();
  for (const p of pages) bySlug.set(p.slug, p);

  const outRel = new Map<string, Relation[]>();
  const inRel = new Map<string, { field: string; from: string }[]>();
  for (const p of pages) {
    const rels = extractRelations(p);
    if (rels.length) outRel.set(p.slug, rels);
    for (const r of rels) pushTo(inRel, r.target, { field: r.field, from: p.slug });
  }

  const outLinks = new Map<string, string[]>();
  const inLinks = new Map<string, string[]>();
  for (const p of pages) {
    const targets = [...new Set(extractWikiLinkTargets(p.body))].filter((t) => t !== p.slug);
    if (targets.length) outLinks.set(p.slug, targets);
    for ( const t of targets) pushTo(inLinks, t, p.slug);
  }

  const catChildren = new Map<string, string[]>();
  const catParents = new Map<string, string[]>();
  for (const p of pages) {
    if (!isCategoryPage(p)) continue;
    const parents = asArray(p.data.parents).map(String).filter((s) => s !== p.slug);
    if (parents.length) catParents.set(p.slug, [...new Set(parents)]);
    for (const par of new Set(parents)) pushTo(catChildren, par, p.slug);
  }

  const directMembers = new Map<string, PageEntry[]>();
  for (const p of pages) {
    for (const c of new Set(asArray(p.data.categories).map(String))) {
      if (c !== p.slug) pushTo(directMembers, c, p);
    }
  }

  // 転送は連鎖を解決しておく（ループは打ち切り、検証は W-13）
  const redirectTo = new Map<string, string>();
  for (const from of Object.keys(redirects)) {
    const seen = new Set<string>([from]);
    let cur = redirects[from];
    while (cur && redirects[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = redirects[cur];
    }
    // 循環に入った場合は転送先として登録しない
    if (cur && !seen.has(cur)) redirectTo.set(from, cur);
  }

  const ancestorsCache = new Map<string, Set<string>>();
  const ancestors = (slug: string): Set<string> => {
    const hit = ancestorsCache.get(slug);
    if (hit) return hit;
    const result = new Set<string>();
    const stack = [...(catParents.get(slug) ?? [])];
    while (stack.length) {
      const cur = stack.pop()!;
      if (result.has(cur)) continue;
      result.add(cur);
      for (const par of catParents.get(cur) ?? []) stack.push(par);
    }
    result.delete(slug); // 循環で自分に戻っても祖先には含めない
    ancestorsCache.set(slug, result);
    return result;
  };

  const descendantsCache = new Map<string, Set<string>>();
  const descendants = (slug: string): Set<string> => {
    const hit = descendantsCache.get(slug);
    if (hit) return hit;
    const result = new Set<string>();
    const stack = [...(catChildren.get(slug) ?? [])];
    while (stack.length) {
      const cur = stack.pop()!;
      if (result.has(cur)) continue;
      result.add(cur);
      for (const ch of catChildren.get(cur) ?? []) stack.push(ch);
    }
    result.delete(slug); // 循環で自分に戻っても子孫には含めない
    descendantsCache.set(slug, result);
    return result;
  };

  const allMembersCache = new Map<string, PageEntry[]>();
  const allMembers = (slug: string): PageEntry[] => {
    const hit = allMembersCache.get(slug);
    if (hit) return hit;
    const scope = new Set<string>([slug, ...descendants(slug)]);
    const seen = new Set<string>();
    const out: PageEntry[] = [];
    for (const s of scope) {
      for (const p of directMembers.get(s) ?? []) {
        if (p.slug === slug || seen.has(p.slug)) continue;
        seen.add(p.slug);
        out.push(p);
      }
    }
    allMembersCache.set(slug, out);
    return out;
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
    pageName(slug: string) {
      const p = bySlug.get(slug);
      return p ? String(p.data.name ?? p.slug) : undefined;
    },
  };
}

let defaultGraph: Graph | null = null;
let defaultGraphKey: PageEntry[] | null = null;

/** 既定のグラフ（loadPages の結果が差し替わったら作り直す） */
export function getGraph(redirects?: Record<string, string>): Graph {
  const pages = loadPages();
  if (!defaultGraph || defaultGraphKey !== pages) {
    defaultGraph = buildGraph(pages, redirects ?? loadRedirects());
    defaultGraphKey = pages;
  }
  return defaultGraph;
}
