import { loadPages, loadRedirects, type PageEntry } from './content';
import type { Relation } from './relations';
// @ts-ignore JS モジュール（共有中核）
import { buildGraphModel, CATEGORY_COLLECTIONS, isCategoryPageLike } from './graph-core.js';

/** カテゴリとして扱うコレクション（W-08）。これらと仮想カテゴリがカテゴリグラフの節になる */
export { CATEGORY_COLLECTIONS };

export function isCategoryPage(p: PageEntry): boolean {
  return isCategoryPageLike(p);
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

// @ts-ignore JS モジュール（共有中核）
export { extractWikiLinkTargets, stripCodeSegments, blankInlineCode } from './graph-core.js';

/**
 * 索引（グラフ）を一度だけ作る（W-06）。構築ロジックの正本は graph-core.js
 * （ビルドスクリプトと共有、N-22）。以降の参照はすべて Map 経由にし、
 * ページ単位の線形探索をなくす。
 */
export function buildGraph(
  pages: PageEntry[] = loadPages(),
  redirects: Record<string, string> = {},
): Graph {
  const model = buildGraphModel(pages, redirects);
  return {
    ...model,
    pageName(slug: string) {
      return model.nameOf(slug);
    },
  } as Graph;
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
