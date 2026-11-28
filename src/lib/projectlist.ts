import { loadPages, type PageEntry } from './content';
import { pageUrl, projectListUrl } from './url.js';
// @ts-ignore JS モジュール
import { cleanText } from './slug.js';
import { esc } from './md/context';
import { sysAttr } from './sysmark';
import { shouldRender } from './renderlist';

/**
 * 配布物一覧（/project/）のページ分け。
 * 全件を1ページに並べると規模に比例して巨大になるため、
 * カテゴリの所属一覧と同じ上限でページ分けする。
 */
export const PROJECTS_PER_PAGE = 200;

export interface ProjectListProps {
  current: number;
  pages: number;
  total: number;
  assembled: string;
  links: { rel: string; href: string }[];
}

export function sortedProjects(): PageEntry[] {
  return loadPages().filter((p) => p.collection === 'project');
}

function navHtml(current: number, pages: number): string {
  if (pages <= 1) return '';
  const parts: string[] = [];
  if (current > 1) parts.push(`<a href="${projectListUrl(current - 1)}">前へ</a>`);
  parts.push(`<span>${current} / ${pages}</span>`);
  if (current < pages) parts.push(`<a href="${projectListUrl(current + 1)}">次へ</a>`);
  return `<nav class="pagination"${sysAttr}>${parts.join(' ')}</nav>`;
}

export function projectListProps(nth: number): ProjectListProps | null {
  const all = sortedProjects();
  const pages = Math.max(1, Math.ceil(all.length / PROJECTS_PER_PAGE));
  if (nth > pages) return null;
  const slice = all.slice((nth - 1) * PROJECTS_PER_PAGE, nth * PROJECTS_PER_PAGE);
  const items = slice
    .map((p) => {
      const status = p.data.status ? `（${esc(cleanText(String(p.data.status)))}）` : '';
      return `<li><a href="${pageUrl(p.slug)}">${esc(cleanText(String(p.data.name ?? p.slug)))}</a>${status}</li>`;
    })
    .join('');
  const links = [{ rel: 'canonical', href: projectListUrl(nth) }];
  if (nth > 1) links.push({ rel: 'prev', href: projectListUrl(nth - 1) });
  if (nth < pages) links.push({ rel: 'next', href: projectListUrl(nth + 1) });
  return {
    current: nth,
    pages,
    total: all.length,
    assembled: `<ul>${items}</ul>${navHtml(nth, pages)}`,
    links,
  };
}

/** nth ページ目の静的パス（差分ビルドの描画リストに従う） */
export function projectListPaths(nth: number): { params: { n: string }; props: ProjectListProps }[] {
  if (!shouldRender(`projlist:${nth}`)) return [];
  const props = projectListProps(nth);
  if (!props) return [];
  return [{ params: { n: String(nth) }, props }];
}
