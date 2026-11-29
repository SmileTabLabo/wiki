import { getGraph, isCategoryPage } from './graph';
import { pageUrl, allMembersUrl } from './url.js';
import { collectionLabel } from './collections.js';
// @ts-ignore JS モジュール
import { cleanText } from './slug.js';
import { sysAttr } from './sysmark';
import type { PageEntry } from './content';

/** カテゴリ所属ページの1ページあたり件数（W-08） */
export const MEMBERS_PER_PAGE = 200;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function pageNameOf(p: PageEntry): string {
  return cleanText(String(p.data.name ?? p.slug));
}

export function sortByName(pages: PageEntry[]): PageEntry[] {
  return [...pages].sort((a, b) => pageNameOf(a).localeCompare(pageNameOf(b), 'ja') || a.slug.localeCompare(b.slug));
}

function memberListHtml(pages: PageEntry[]): string {
  return `<ul>${pages.map((p) => `<li><a href="${pageUrl(p.slug)}">${esc(pageNameOf(p))}</a></li>`).join('')}</ul>`;
}

/** 直接の所属ページを種別ごとにまとめた HTML（先頭ページ分） */
export function directMembersHtml(category: PageEntry, limit = MEMBERS_PER_PAGE): { html: string; total: number; pages: number } {
  const g = getGraph();
  const members = sortByName(g.directMembers.get(category.slug) ?? []);
  const total = members.length;
  const pages = Math.max(1, Math.ceil(total / MEMBERS_PER_PAGE));
  const slice = members.slice(0, limit);
  const byCollection = new Map<string, PageEntry[]>();
  for (const p of slice) {
    const arr = byCollection.get(p.collection) ?? [];
    arr.push(p);
    byCollection.set(p.collection, arr);
  }
  let html = '';
  for (const [col, ps] of [...byCollection.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    html += `<h3>${esc(collectionLabel(col))}</h3>${memberListHtml(ps)}`;
  }
  if (total === 0) html = '<p>所属ページはありません。</p>';
  return { html, total, pages };
}

/** ページ分けした所属ページ一覧（n ページ目、1始まり） */
export function membersPageHtml(members: PageEntry[], n: number): string {
  const slice = members.slice((n - 1) * MEMBERS_PER_PAGE, n * MEMBERS_PER_PAGE);
  return memberListHtml(slice);
}

export function childCategoriesHtml(category: PageEntry): string {
  const g = getGraph();
  const children = sortByName(
    (g.catChildren.get(category.slug) ?? [])
      .map((s) => g.bySlug.get(s))
      .filter((p): p is PageEntry => !!p),
  );
  if (!children.length) return '<p>子カテゴリはありません。</p>';
  return memberListHtml(children);
}

/** ページ分けナビゲーション */
export function paginationNavHtml(opts: {
  slug: string;
  current: number;
  pages: number;
  kind: 'direct' | 'all';
}): string {
  if (opts.pages <= 1) return '';
  const url = (n: number) =>
    opts.kind === 'direct' ? pageUrl(opts.slug, { page: n }) : allMembersUrl(opts.slug, n);
  const parts: string[] = [];
  if (opts.current > 1) parts.push(`<a href="${url(opts.current - 1)}">前へ</a>`);
  parts.push(`<span aria-current="page">${opts.current} / ${opts.pages}</span>`);
  if (opts.current < opts.pages) parts.push(`<a href="${url(opts.current + 1)}">次へ</a>`);
  return `<nav class="stl-pagination" aria-label="ページ送り"${sysAttr}>${parts.join(' ')}</nav>`;
}

export function headLinksFor(opts: {
  slug: string;
  current: number;
  pages: number;
  kind: 'direct' | 'all';
}): { rel: string; href: string }[] {
  const links: { rel: string; href: string }[] = [];
  const url = (n: number) =>
    opts.kind === 'direct' ? pageUrl(opts.slug, { page: n }) : allMembersUrl(opts.slug, n);
  links.push({ rel: 'canonical', href: url(opts.current) });
  if (opts.current > 1) links.push({ rel: 'prev', href: url(opts.current - 1) });
  if (opts.current < opts.pages) links.push({ rel: 'next', href: url(opts.current + 1) });
  return links;
}

export { isCategoryPage };
