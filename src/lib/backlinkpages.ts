import { loadPages, reverseLinks, REVERSE_DIRECT_LIMIT, type PageEntry } from './content';
import { pageUrl, backlinksUrl, editUrl } from './url.js';
// @ts-ignore JS モジュール
import { cleanText } from './slug.js';
import { esc } from './md/context';
import { sysAttr } from './sysmark';
import { shouldRender } from './renderlist';

/**
 * 参照元の全件一覧（M-2）。生成するのは、本体ページから誘導される
 * 「直接の参照元が上限を超えたページ」だけ（本体と同じ条件）。
 * 全件一覧も上限ごとにページ分けし、1ページの大きさに上限を持たせる。
 */
export const BACKLINKS_PER_PAGE = REVERSE_DIRECT_LIMIT;

export interface BacklinkPageProps {
  page: PageEntry;
  current: number;
  pages: number;
  total: number;
  assembled: string;
  links: { rel: string; href: string }[];
}

function navHtml(slug: string, current: number, pages: number): string {
  if (pages <= 1) return '';
  const prev = current > 1
    ? `<a href="${backlinksUrl(slug, current - 1)}">前の ${BACKLINKS_PER_PAGE} 件</a>`
    : `前の ${BACKLINKS_PER_PAGE} 件`;
  const next = current < pages
    ? `<a href="${backlinksUrl(slug, current + 1)}">次の ${BACKLINKS_PER_PAGE} 件</a>`
    : `次の ${BACKLINKS_PER_PAGE} 件`;
  return `<nav class="pagination"${sysAttr}>(${prev} | ${next})</nav>`;
}

function linksFor(slug: string, current: number, pages: number): { rel: string; href: string }[] {
  const links = [{ rel: 'canonical', href: backlinksUrl(slug, current) }];
  if (current > 1) links.push({ rel: 'prev', href: backlinksUrl(slug, current - 1) });
  if (current < pages) links.push({ rel: 'next', href: backlinksUrl(slug, current + 1) });
  return links;
}

/** nth ページ目（1始まり）の props。生成対象でなければ null */
export function backlinkPageProps(page: PageEntry, nth: number): BacklinkPageProps | null {
  const rev = reverseLinks(page.slug, { directLimit: nth * BACKLINKS_PER_PAGE });
  // 生成条件は本体ページの誘導条件と同じ（直接の参照元が上限を超えること）
  if (rev.directTotal <= BACKLINKS_PER_PAGE) return null;
  const pages = Math.max(1, Math.ceil(rev.directTotal / BACKLINKS_PER_PAGE));
  if (nth > pages) return null;
  const direct = rev.direct.slice((nth - 1) * BACKLINKS_PER_PAGE, nth * BACKLINKS_PER_PAGE);
  const directItems = direct
    .map(
      (p) =>
        `<li><a href="${pageUrl(p.slug)}">${esc(cleanText(String(p.data.name ?? p.slug)))}</a> ` +
        `(<a href="${backlinksUrl(p.slug)}">← リンク</a> | <a href="${editUrl(p.collection, p.slug)}">編集</a>)</li>`,
    )
    .join('');
  const targetName = esc(cleanText(String(page.data.name ?? page.slug)));
  let assembled =
    `<p>以下のページが、<strong>${targetName}</strong> にリンクしています:</p>` +
    `<p>${direct.length}件の項目を表示中</p><ul id="mw-whatlinkshere-list">${directItems}</ul>`;
  if (nth === 1 && rev.indirect.length) {
    const indirectItems = rev.indirect
      .map(
        (r) =>
          `<li><a href="${pageUrl(r.page.slug)}">${esc(cleanText(String(r.page.data.name ?? r.page.slug)))}</a>（<a href="${pageUrl(r.via.slug)}">${esc(cleanText(String(r.via.data.name ?? r.via.slug)))}</a> 経由）</li>`,
      )
      .join('');
    assembled += `<h2>2段辿り</h2><ul>${indirectItems}</ul>`;
  }
  assembled += navHtml(page.slug, nth, pages);
  return { page, current: nth, pages, total: rev.directTotal, assembled, links: linksFor(page.slug, nth, pages) };
}

/** nth ページ目の静的パス一覧（差分ビルドの描画リストに従う） */
export function backlinkPaths(nth: number): { params: { slug: string; n?: string }; props: BacklinkPageProps }[] {
  const out: { params: { slug: string; n?: string }; props: BacklinkPageProps }[] = [];
  for (const page of loadPages()) {
    if (!shouldRender(`backlinks:${page.slug}:${nth}`)) continue;
    const props = backlinkPageProps(page, nth);
    if (!props) continue;
    out.push({
      params: nth === 1 ? { slug: page.slug } : { slug: page.slug, n: String(nth) },
      props,
    });
  }
  return out;
}
