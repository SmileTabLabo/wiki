import fs from 'node:fs';
import path from 'node:path';
import { createLoader, parseYamlText, COLLECTIONS } from './load.js';
import { getGraph } from './graph';

export interface PageEntry {
  slug: string;
  collection: string;
  data: Record<string, any>;
  body: string;
  virtual?: boolean;
  /** content/<collection>/<slug>.md（仮想ページは null） */
  path: string | null;
}

export { COLLECTIONS };

const ROOT = process.cwd();
// 計測・検証用に CONTENT_DIR で差し替え可能にする（W-25）
const CONTENT_DIR = process.env.CONTENT_DIR
  ? path.resolve(ROOT, process.env.CONTENT_DIR)
  : path.join(ROOT, 'content');
const loader = createLoader(CONTENT_DIR);

export function loadPages(): PageEntry[] {
  return loader.loadPages() as PageEntry[];
}

export function invalidateContentCache(): void {
  loader.invalidate();
}

export function asArray(v: any): any[] {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

export function pageBySlug(slug: string): PageEntry | undefined {
  return getGraph().bySlug.get(slug);
}

export function pageName(slug: string): string | undefined {
  const p = pageBySlug(slug);
  return p ? String(p.data.name ?? p.slug) : undefined;
}

export function pageExists(slug: string): boolean {
  return !!pageBySlug(slug);
}

/** frontmatter のどこか（スカラー/配列/ネストしたオブジェクト）で slug を参照しているか */
export function referencesSlug(data: Record<string, any>, slug: string): boolean {
  const walk = (v: any): boolean => {
    if (typeof v === 'string') return v === slug;
    if (Array.isArray(v)) return v.some(walk);
    if (v && typeof v === 'object') return Object.values(v).some(walk);
    return false;
  };
  // categories / parents は分類所属であり「関連」ではないので除外する
  const { categories, parents, ...rest } = data ?? {};
  return walk(rest);
}

/** 逆引き一覧の表示上限（N-14）。ハブページでも HTML が膨らまないようにする */
export const REVERSE_DIRECT_LIMIT = 200;
export const REVERSE_INDIRECT_LIMIT = 200;

export interface ReverseLinks {
  direct: PageEntry[];
  indirect: { page: PageEntry; via: PageEntry }[];
  /** 直接の参照元の総数（上限で切った場合は direct.length より大きい） */
  directTotal: number;
  truncated: boolean;
}

/** 逆引き: このページを関連に持つページ（直接）と、2段辿り（SoC→端末等）。W-06/W-07 でグラフ＋関連項目のみに移行 */
export function reverseLinks(
  slug: string,
  opts: { directLimit?: number; indirectLimit?: number } = {},
): ReverseLinks {
  const directLimit = opts.directLimit ?? REVERSE_DIRECT_LIMIT;
  const indirectLimit = opts.indirectLimit ?? REVERSE_INDIRECT_LIMIT;
  const g = getGraph();
  const directAll: PageEntry[] = [];
  const seenDirect = new Set<string>();
  for (const rel of g.inRel.get(slug) ?? []) {
    if (rel.from === slug || seenDirect.has(rel.from)) continue;
    const p = g.bySlug.get(rel.from);
    if (p) { directAll.push(p); seenDirect.add(rel.from); }
  }
  const direct = directAll.slice(0, directLimit);
  const indirect: { page: PageEntry; via: PageEntry }[] = [];
  const seen = new Set<string>();
  for (const via of directAll) {
    for (const rel of g.inRel.get(via.slug) ?? []) {
      if (rel.from === slug || seenDirect.has(rel.from) || rel.from === via.slug || seen.has(rel.from)) continue;
      const p = g.bySlug.get(rel.from);
      if (!p) continue;
      seen.add(rel.from);
      indirect.push({ page: p, via });
      if (indirect.length >= indirectLimit) break;
    }
    if (indirect.length >= indirectLimit) break;
  }
  return {
    direct,
    indirect,
    directTotal: directAll.length,
    truncated: directAll.length > direct.length,
  };
}

/** カテゴリの子孫カテゴリ slug 集合（自分を含む） */
export function categoryDescendants(slug: string): Set<string> {
  const g = getGraph();
  return new Set<string>([slug, ...g.descendants(slug)]);
}

export function childCategories(slug: string): PageEntry[] {
  const g = getGraph();
  return (g.catChildren.get(slug) ?? [])
    .map((s) => g.bySlug.get(s))
    .filter((p): p is PageEntry => !!p);
}

/** カテゴリ所属ページ（子孫カテゴリ経由も含む） */
export function categoryMembers(slug: string): PageEntry[] {
  return getGraph().allMembers(slug);
}

let redirectsCache: { fp: string; value: Record<string, string> } | null = null;

/**
 * 転送表を読む。ビルド中は一度だけ読み、dev ではファイルの mtime/サイズで
 * 変化を検出する（N-1: ページ描画ごとの再読み込みをやめる）。
 * DATA_DIR があればそちらの data/ を見る（計測・テスト用、build.mjs と同じ規則）。
 */
export function loadRedirects(): Record<string, string> {
  const dataDir = process.env.DATA_DIR ? path.resolve(ROOT, process.env.DATA_DIR) : path.join(ROOT, 'data');
  const file = path.join(dataDir, 'redirects.yaml');
  let fp = 'build';
  if (process.env.STL_BUILD !== '1') {
    try {
      const st = fs.statSync(file);
      fp = `${st.mtimeMs}:${st.size}`;
    } catch {
      fp = 'missing';
    }
  }
  if (redirectsCache && redirectsCache.fp === fp) return redirectsCache.value;
  let value: Record<string, string> = {};
  if (fs.existsSync(file)) {
    const parsed = parseYamlText(fs.readFileSync(file, 'utf-8'), 'data/redirects.yaml');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      value = Object.fromEntries(Object.entries(parsed as Record<string, any>).map(([k, v]) => [k, String(v)]));
    }
  }
  redirectsCache = { fp, value };
  return value;
}

export function updatedStr(p: PageEntry): string {
  const u = p.data.updated;
  if (!u) return '';
  if (u instanceof Date) return u.toISOString().slice(0, 10);
  return String(u);
}
