import { getGraph, isCategoryPage } from './graph';
import { pageUrl, allMembersUrl } from './url.js';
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

/**
 * 名前順の一覧を、先頭の文字ごとの群で区切った HTML（CategoryViewer の
 * getCategoryItems 相当）。入力は名前順にソート済みである前提で、
 * 並びはそのまま維持する。全体を .mw-category で包み、項目が6件を
 * 超えると段組み（mw-category-columns）にする（C3-3）。
 */
export function letterGroupedListHtml(pages: PageEntry[]): string {
  let groups = '';
  let letter: string | null = null;
  let group: PageEntry[] = [];
  const flush = () => {
    if (letter !== null && group.length) {
      groups += `<div class="mw-category-group"${sysAttr}><h3>${esc(letter)}</h3>${memberListHtml(group)}</div>`;
    }
    group = [];
  };
  for (const p of pages) {
    const first = [...pageNameOf(p)][0] ?? '';
    if (first !== letter) {
      flush();
      letter = first;
    }
    group.push(p);
  }
  flush();
  if (!groups) return '';
  const cls = pages.length > 6 ? 'mw-category mw-category-columns' : 'mw-category';
  return `<div class="${cls}"${sysAttr}>${groups}</div>`;
}

/** 直接の所属ページを先頭の文字ごとにまとめた HTML（先頭ページ分） */
export function directMembersHtml(category: PageEntry, limit = MEMBERS_PER_PAGE): { html: string; total: number; pages: number } {
  const g = getGraph();
  const members = sortByName(g.directMembers.get(category.slug) ?? []);
  const total = members.length;
  const pages = Math.max(1, Math.ceil(total / MEMBERS_PER_PAGE));
  const slice = members.slice(0, limit);
  let html = letterGroupedListHtml(slice);
  if (total === 0) html = '<p>所属ページはありません。</p>';
  return { html, total, pages };
}

/** ページ分けした所属ページ一覧（n ページ目、1始まり） */
export function membersPageHtml(members: PageEntry[], n: number): string {
  const slice = members.slice((n - 1) * MEMBERS_PER_PAGE, n * MEMBERS_PER_PAGE);
  return letterGroupedListHtml(slice);
}

/** 下位カテゴリのページ一覧（名前順） */
export function childCategoryPages(category: PageEntry): PageEntry[] {
  const g = getGraph();
  return sortByName(
    (g.catChildren.get(category.slug) ?? [])
      .map((s) => g.bySlug.get(s))
      .filter((p): p is PageEntry => !!p),
  );
}

export function childCategoriesHtml(category: PageEntry): string {
  const children = childCategoryPages(category);
  if (!children.length) return '<p>子カテゴリはありません。</p>';
  return letterGroupedListHtml(children);
}

/**
 * 下位カテゴリの一覧（CategoryTree の表示相当、Q3-7）。
 * 各行は ▸（下位カテゴリがあれば青、なければ灰色）＋名前＋件数
 * 「(Nサブカテゴリ、Nページ)」。箇条書きの点はない。件数は直接の
 * 所属（下位カテゴリ数・ページ数）で、0 の側は出さない。
 * 展開はしない（静的生成のため。名前のリンクで下位カテゴリへ行ける）。
 */
export function childCategoriesTreeHtml(category: PageEntry): string {
  const g = getGraph();
  const children = childCategoryPages(category);
  if (!children.length) return '';
  const items = children.map((p) => {
    const subcats = g.catChildren.get(p.slug)?.length ?? 0;
    const pages = g.directMembers.get(p.slug)?.length ?? 0;
    const parts: string[] = [];
    if (subcats > 0) parts.push(`${subcats}サブカテゴリ`);
    if (pages > 0) parts.push(`${pages}ページ`);
    const count = parts.length ? ` <span class="mw-category-tree-count"${sysAttr}>(${parts.join('、')})</span>` : '';
    const toggleCls = subcats > 0 ? 'mw-category-tree-toggle mw-category-tree-has-children' : 'mw-category-tree-toggle';
    return `<li><span class="${toggleCls}"${sysAttr}>▸</span> <a href="${pageUrl(p.slug)}">${esc(pageNameOf(p))}</a>${count}</li>`;
  }).join('');
  return `<ul class="mw-category-tree"${sysAttr}>${items}</ul>`;
}

/** 下位カテゴリの件数の文言（CategoryViewer の category-subcat-count 相当） */
export function subcatCountText(total: number, shown: number): string {
  return `このカテゴリには下位カテゴリ ${total} 件が含まれており、そのうち以下の ${shown} 件を表示しています。`;
}

/** 所属ページの件数の文言（CategoryViewer の category-article-count 相当） */
export function memberCountText(total: number, shown: number): string {
  return `このカテゴリには ${total} ページが含まれており、そのうち以下の ${shown} ページを表示しています。`;
}

/**
 * カテゴリページの前後リンク（CategoryViewer の getSectionPagingLinks 相当）。
 * 「(前のページ) (次のページ)」の形で、端では該当側をリンクにせず文字だけ残す。
 */
export function categoryPagingLinksHtml(opts: { slug: string; current: number; pages: number }): string {
  if (opts.pages <= 1) return '';
  const prev = opts.current > 1
    ? `<a href="${pageUrl(opts.slug, { page: opts.current - 1 })}">前のページ</a>`
    : '前のページ';
  const next = opts.current < opts.pages
    ? `<a href="${pageUrl(opts.slug, { page: opts.current + 1 })}">次のページ</a>`
    : '次のページ';
  return `<nav class="stl-pagination" aria-label="ページ送り"${sysAttr}>(${prev}) (${next})</nav>`;
}

/** #mw-pages の節（見出し・件数の文言・上下の前後リンク・一覧） */
export function mwPagesSectionHtml(opts: {
  slug: string;
  categoryName: string;
  total: number;
  shown: number;
  current: number;
  pages: number;
  listHtml: string;
  afterHtml?: string;
}): string {
  const paging = categoryPagingLinksHtml(opts);
  return `<div id="mw-pages"${sysAttr}><h2${sysAttr}>カテゴリ「${esc(opts.categoryName)}」にあるページ</h2>` +
    `<p>${memberCountText(opts.total, opts.shown)}</p>${paging}${opts.listHtml}${paging}${opts.afterHtml ?? ''}</div>`;
}

/**
 * カテゴリページの生成部分全体（CategoryViewer の mw-category-generated 相当）。
 * 下位カテゴリ → 所属ページの順で、空の節は出さない。両方とも空なら空の案内だけを出す。
 */
export function categoryGeneratedHtml(category: PageEntry): { html: string; total: number; pages: number } {
  const g = getGraph();
  const children = childCategoryPages(category);
  const direct = directMembersHtml(category);
  let inner = '';
  if (children.length) {
    inner += `<div id="mw-subcategories"${sysAttr}><h2${sysAttr}>下位カテゴリ</h2>` +
      `<p>${subcatCountText(children.length, children.length)}</p>${childCategoriesTreeHtml(category)}</div>`;
  }
  if (direct.total > 0) {
    const allLink = `<p><a href="${allMembersUrl(category.slug)}">配下の全ページ（${g.allMembers(category.slug).length}件）</a></p>`;
    inner += mwPagesSectionHtml({
      slug: category.slug,
      categoryName: pageNameOf(category),
      total: direct.total,
      shown: Math.min(direct.total, MEMBERS_PER_PAGE),
      current: 1,
      pages: direct.pages,
      listHtml: direct.html,
      afterHtml: allLink,
    });
  }
  if (!inner) inner = '<p>このカテゴリにはページもメディアも含まれていません。</p>';
  return { html: `<div class="mw-category-generated"${sysAttr}>${inner}</div>`, total: direct.total, pages: direct.pages };
}

/** ページ分けナビゲーション（CategoryViewer の「(前のページ) (次のページ)」の形。5.9） */
export function paginationNavHtml(opts: {
  slug: string;
  current: number;
  pages: number;
  kind: 'direct' | 'all';
}): string {
  if (opts.pages <= 1) return '';
  const url = (n: number) =>
    opts.kind === 'direct' ? pageUrl(opts.slug, { page: n }) : allMembersUrl(opts.slug, n);
  const prev = opts.current > 1 ? `<a href="${url(opts.current - 1)}">前のページ</a>` : '前のページ';
  const next = opts.current < opts.pages ? `<a href="${url(opts.current + 1)}">次のページ</a>` : '次のページ';
  return `<nav class="stl-pagination" aria-label="ページ送り"${sysAttr}>(${prev}) (${next})</nav>`;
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
