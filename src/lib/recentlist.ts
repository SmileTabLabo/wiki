import { recentRows, loadHistory, RECENT_PER_PAGE, type RecentRow, type RecentRowChange } from './gitlog';
import { pageUrl, recentUrl, commitUrl, historyUrl } from './url.js';
// @ts-ignore JS モジュール
import { cleanText } from './slug.js';
import { slugFromContentPath } from './gitlog-core.js';
import { sysAttr } from './sysmark';
import { shouldRender } from './renderlist';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 最近の更新の1行（コミット × ページ） */
export interface RecentLine {
  row: RecentRow;
  change: RecentRowChange;
  /** そのコミットでページが追加された（git のステータス A） */
  added: boolean;
}

let addedCache: { commits: unknown; map: Map<string, Set<string>> } | null = null;

/** コミット hash → そのコミットで追加された slug の集合 */
function addedSlugsByHash(): Map<string, Set<string>> {
  const h = loadHistory();
  if (addedCache && addedCache.commits === h.commits) return addedCache.map;
  const map = new Map<string, Set<string>>();
  for (const c of h.commits) {
    for (const ch of c.changes) {
      if (ch.status !== 'A') continue;
      const info = slugFromContentPath(ch.path);
      if (!info) continue;
      let set = map.get(c.hash);
      if (!set) {
        set = new Set();
        map.set(c.hash, set);
      }
      set.add(info.slug);
    }
  }
  addedCache = { commits: h.commits, map };
  return map;
}

let linesCache: { rows: RecentRow[]; lines: RecentLine[] } | null = null;

/** 全行を「コミット × ページ」に平らにした一覧（新しい順）。一度だけ変換してメモ化する */
export function recentLines(): RecentLine[] {
  const rows = recentRows();
  if (linesCache && linesCache.rows === rows) return linesCache.lines;
  const added = addedSlugsByHash();
  const lines: RecentLine[] = [];
  for (const row of rows) {
    for (const change of row.changes) {
      lines.push({ row, change, added: !!row.hash && (added.get(row.hash)?.has(change.slug) ?? false) });
    }
  }
  linesCache = { rows, lines };
  return lines;
}

export function recentLinesTotalPages(): number {
  return Math.max(1, Math.ceil(recentLines().length / RECENT_PER_PAGE));
}

/**
 * URL のページ番号（1 = 最新）で引く。
 * ページ分割は行を平らにしてから古い側で固定するため、
 * 新しいコミットが増えても古いページの内容は変わらない（N-2）。
 */
export function recentLinesPage(n: number): { lines: RecentLine[]; totalPages: number } {
  const totalPages = recentLinesTotalPages();
  const oldest = [...recentLines()].reverse();
  const chunkIndex = Math.min(Math.max(totalPages - n, 0), totalPages - 1);
  const slice = oldest.slice(chunkIndex * RECENT_PER_PAGE, (chunkIndex + 1) * RECENT_PER_PAGE);
  return { lines: slice.reverse(), totalPages };
}

const dateHeadingFmt = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
});

/** YYYY-MM-DD → 「2026年12月1日 (火)」（曜日は Asia/Tokyo で算出） */
export function recentDateHeading(date: string): string {
  const parts = dateHeadingFmt.formatToParts(new Date(`${date}T00:00:00+09:00`));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}年${get('month')}月${get('day')}日 (${get('weekday')})`;
}

function lineHtml(line: RecentLine): string {
  const { row, change } = line;
  const parts: string[] = [];
  if (row.hash) {
    // 区切り（括弧・「 | 」・「. .」・「；」）は CSS が出す（R3-1）
    parts.push(
      `<span class="mw-changeslist-links"><span><a href="${commitUrl(row.hash)}">差分</a></span>` +
      `<span><a href="${historyUrl(`content/${change.collection}/${change.slug}.md`)}">履歴</a></span></span>`,
    );
    parts.push('<span class="mw-changeslist-separator"></span>');
  }
  if (line.added) parts.push('<abbr class="newpage" title="ページの新規作成">N</abbr>');
  parts.push(
    change.deleted
      ? `<span class="mw-changeslist-title">${esc(cleanText(change.name))}（削除）</span>`
      : `<a class="mw-changeslist-title" href="${pageUrl(change.slug)}">${esc(cleanText(change.name))}</a>`,
  );
  if (row.time) {
    parts.push('<span class="mw-changeslist-separator--semicolon"></span>');
    parts.push(`<span class="mw-changeslist-date">${esc(row.time)}</span>`);
    parts.push('<span class="mw-changeslist-separator"></span>');
  }
  if (row.author) parts.push(`<span class="mw-userlink">${esc(cleanText(row.author))}</span>`);
  if (row.subject) {
    // 要約はリンクにせず、括弧つきの斜体にする（R3-3）
    parts.push(`<span class="comment">(${esc(cleanText(row.subject))})</span>`);
  }
  return `<li class="mw-changeslist-line"><span class="mw-changeslist-line-inner">${parts.join(' ')}</span></li>`;
}

/** 最近の更新の行一覧 HTML（日付でまとめ、行はコミット × ページ） */
export function recentLinesHtml(lines: RecentLine[]): string {
  if (!lines.length) return '<p>更新履歴がありません。</p>';
  let html = '';
  let openDate = '';
  let items: string[] = [];
  const flush = () => {
    if (items.length) html += `<h4>${esc(recentDateHeading(openDate))}</h4><ul class="special">${items.join('')}</ul>`;
    items = [];
  };
  for (const line of lines) {
    if (line.row.date !== openDate) {
      flush();
      openDate = line.row.date;
    }
    items.push(lineHtml(line));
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
  const totalPages = recentLinesTotalPages();
  const out: { params: { n: string }; props: { n: number } }[] = [];
  for (let n = 2; n <= totalPages; n++) {
    if (!shouldRender(`recent:${totalPages - n}`)) continue;
    out.push({ params: { n: String(n) }, props: { n } });
  }
  return out;
}
