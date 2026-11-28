import fs from 'node:fs';
import path from 'node:path';
import { createLoader, parseYamlText, COLLECTIONS } from './load.js';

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
const CONTENT_DIR = path.join(ROOT, 'content');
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

/** 逆引き: このページを関連に持つページ（直接）と、2段辿り（SoC→端末等） */
export function reverseLinks(slug: string): { direct: PageEntry[]; indirect: { page: PageEntry; via: PageEntry }[] } {
  const pages = loadPages();
  const direct = pages.filter((p) => p.slug !== slug && referencesSlug(p.data, slug));
  const indirect: { page: PageEntry; via: PageEntry }[] = [];
  const directSlugs = new Set(direct.map((p) => p.slug));
  for (const via of direct) {
    for (const p of pages) {
      if (p.slug === slug || directSlugs.has(p.slug) || p.slug === via.slug) continue;
      if (referencesSlug(p.data, via.slug)) indirect.push({ page: p, via });
    }
  }
  const seen = new Set<string>();
  return {
    direct,
    indirect: indirect.filter((i) => (seen.has(i.page.slug) ? false : (seen.add(i.page.slug), true))),
  };
}

/** カテゴリの子孫カテゴリ slug 集合（自分を含む） */
export function categoryDescendants(slug: string): Set<string> {
  const pages = loadPages();
  const result = new Set<string>([slug]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of pages) {
      if (p.collection !== 'category') continue;
      if (result.has(p.slug)) continue;
      if (asArray(p.data.parents).some((par: any) => result.has(String(par)))) {
        result.add(p.slug);
        changed = true;
      }
    }
  }
  return result;
}

export function childCategories(slug: string): PageEntry[] {
  return loadPages().filter(
    (p) => p.collection === 'category' && asArray(p.data.parents).map(String).includes(slug),
  );
}

/** カテゴリ所属ページ（子孫カテゴリ経由も含む） */
export function categoryMembers(slug: string): PageEntry[] {
  const scope = categoryDescendants(slug);
  return loadPages().filter(
    (p) => p.collection !== 'category' && asArray(p.data.categories).some((c: any) => scope.has(String(c))),
  );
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
