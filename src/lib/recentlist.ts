import { recentPage, type RecentRow } from './gitlog';
import { pageUrl, recentUrl, commitUrl } from './url.js';
// @ts-ignore JS モジュール
import { cleanText } from './slug.js';
import { sysAttr } from './sysmark';
import { shouldRender } from './renderlist';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 最近の更新の行一覧 HTML（日付でまとめ、行はコミット単位） */
export function recentListHtml(rows: RecentRow[]): string {
  if (!rows.length) return '<p>更新履歴がありません。</p>';
  let html = '';
  let openDate = '';
  let items: string[] = [];
  const flush = () => {
    if (items.length) html += `<h3>${esc(openDate)}</h3><ul>${items.join('')}</ul>`;
    items = [];
  };
  for (const r of rows) {
    if (r.date !== openDate) {
      flush();
      openDate = r.date;
    }
    const changes = r.changes
      .map((c) =>
        c.deleted
          ? `<span>${esc(cleanText(c.name))}（削除）</span>`
          : `<a href="${pageUrl(c.slug)}">${esc(cleanText(c.name))}</a>`,
      )
      .join('、');
    const time = r.time ? ` ${esc(r.time)}` : '';
    const subject = r.subject
      ? r.hash
        ? ` <a href="${commitUrl(r.hash)}">${esc(cleanText(r.subject))}</a>`
        : ` ${esc(cleanText(r.subject))}`
      : '';
    const author = r.author ? ` <span>${esc(cleanText(r.author))}</span>` : '';
    items.push(`<li>${changes}${time}${subject}${author}</li>`);
  }
  flush();
  return html;
}

export function recentNavHtml(current: number, totalPages: number): string {
  if (totalPages <= 1) return '';
  const parts: string[] = [];
  if (current > 1) parts.push(`<a href="${recentUrl(current - 1)}">前へ</a>`);
  parts.push(`<span aria-current="page">${current} / ${totalPages}</span>`);
  if (current < totalPages) parts.push(`<a href="${recentUrl(current + 1)}">次へ</a>`);
  return `<nav class="stl-pagination" aria-label="ページ送り"${sysAttr}>${parts.join(' ')}</nav>`;
}

/**
 * 2ページ目以降の静的パス。URL の番号は新しい側から（2 = 2番目に新しい）、
 * 差分ビルドのキーは古い側からのチャンク番号（N-2）。
 */
export function recentSubPaths(): { params: { n: string }; props: { n: number } }[] {
  const { totalPages } = recentPage(1);
  const out: { params: { n: string }; props: { n: number } }[] = [];
  for (let n = 2; n <= totalPages; n++) {
    if (!shouldRender(`recent:${totalPages - n}`)) continue;
    out.push({ params: { n: String(n) }, props: { n } });
  }
  return out;
}
