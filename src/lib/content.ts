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
  return loadPages().find((p) => p.slug === slug);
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

/** 逆引き: このページを関連に持つページ（直接）と、2段辿り（SoC→端末等）。W-06/W-07 でグラフ＋関連項目のみに移行 */
export function reverseLinks(slug: string): { direct: PageEntry[]; indirect: { page: PageEntry; via: PageEntry }[] } {
  const g = getGraph();
  const direct: PageEntry[] = [];
  const seenDirect = new Set<string>();
  for (const rel of g.inRel.get(slug) ?? []) {
    if (rel.from === slug || seenDirect.has(rel.from)) continue;
    const p = g.bySlug.get(rel.from);
    if (p) { direct.push(p); seenDirect.add(rel.from); }
  }
  const indirect: { page: PageEntry; via: PageEntry }[] = [];
  const seen = new Set<string>();
  for (const via of direct) {
    for (const rel of g.inRel.get(via.slug) ?? []) {
      if (rel.from === slug || seenDirect.has(rel.from) || rel.from === via.slug || seen.has(rel.from)) continue;
      const p = g.bySlug.get(rel.from);
      if (!p) continue;
      seen.add(rel.from);
      indirect.push({ page: p, via });
      if (indirect.length >= 200) break;
    }
    if (indirect.length >= 200) break;
  }
  return { direct, indirect };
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

export function loadRedirects(): Record<string, string> {
  const file = path.join(ROOT, 'data', 'redirects.yaml');
  if (!fs.existsSync(file)) return {};
  const parsed = parseYamlText(fs.readFileSync(file, 'utf-8'), 'data/redirects.yaml');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return Object.fromEntries(Object.entries(parsed as Record<string, any>).map(([k, v]) => [k, String(v)]));
}

export function updatedStr(p: PageEntry): string {
  const u = p.data.updated;
  if (!u) return '';
  if (u instanceof Date) return u.toISOString().slice(0, 10);
  return String(u);
}
