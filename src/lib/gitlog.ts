import path from 'node:path';
import { loadPages, updatedStr, type PageEntry } from './content';
// @ts-ignore JS モジュール
import { collectHistory, slugFromContentPath, type GitHistory, type GitCommit } from './gitlog-core.js';

/**
 * git 履歴（W-15）。収集の中核は gitlog-core.js。
 * 日付は unix 秒で比較し、表示だけ Asia/Tokyo で整形する。
 * 行への変換は一度だけ行ってメモ化する（N-2）。
 */

export interface FileCommit {
  path: string;
  /** ISO日時 */
  date: string;
  message: string;
  hash: string;
}

export interface RecentChange {
  slug: string;
  name: string;
  collection: string;
  date: string;
  datetime: string;
  message: string;
  hash: string;
}

const ROOT = process.cwd();
const CONTENT_DIR = process.env.CONTENT_DIR
  ? path.resolve(ROOT, process.env.CONTENT_DIR)
  : path.join(ROOT, 'content');

let historyCache: GitHistory | null = null;

export function loadHistory(): GitHistory {
  if (historyCache) return historyCache;
  historyCache = collectHistory({
    cwd: ROOT,
    contentDir: CONTENT_DIR,
    cacheFile: path.join(ROOT, '.cache/gitlog.json'),
  }) as GitHistory;
  if (historyCache?.shallow) {
    console.warn('[build] 浅い clone のため git 履歴を使いません（frontmatter にフォールバック）');
  }
  return historyCache!;
}

const dateFmt = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const timeFmt = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** unix 秒 → YYYY-MM-DD（Asia/Tokyo） */
export function formatDate(unixSec: number): string {
  const parts = dateFmt.formatToParts(new Date(unixSec * 1000));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** ページの最終コミット（無ければ null） */
export function lastCommitForPage(page: PageEntry): FileCommit | null {
  const h = loadHistory();
  const f = h.files[page.path];
  if (!f) return null;
  return {
    path: page.path,
    date: new Date(f.time * 1000).toISOString(),
    message: f.subject,
    hash: f.hash,
  };
}

const mwDateFmt = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
});

/** unix 秒 → MediaWiki の日本語日時「2026年11月28日 (土) 14:32」（Asia/Tokyo） */
export function formatDateTimeMw(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const parts = mwDateFmt.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}年${get('month')}月${get('day')}日 (${get('weekday')}) ${timeFmt.format(d)}`;
}

/** ページの最終更新表示: git の最終コミット日時（日時）を優先し、無ければ frontmatter の updated */
export function pageUpdatedStr(page: PageEntry): string {
  const h = loadHistory();
  const f = h.files[page.path];
  if (f) return formatDateTimeMw(f.time);
  return updatedStr(page);
}

export interface RecentRowChange {
  slug: string;
  name: string;
  collection: string;
  deleted: boolean;
}

export interface RecentRow {
  hash: string;
  date: string;
  /** HH:mm（Asia/Tokyo）。フォールバック行では空 */
  time: string;
  subject: string;
  /** Co-authored-by の名前があればそれ、無ければコミット作者名 */
  author: string;
  changes: RecentRowChange[];
}

function authorName(c: GitCommit): string {
  const co = c.coAuthors[0];
  if (co) return co.replace(/<[^>]*>/, '').trim();
  return c.author;
}

// slug → ページの対応表は loadPages の結果ごとに一度だけ作る
let bySlugCache: { pages: PageEntry[]; map: Map<string, PageEntry> } | null = null;
function bySlugMap(): Map<string, PageEntry> {
  const pages = loadPages();
  if (!bySlugCache || bySlugCache.pages !== pages) {
    bySlugCache = { pages, map: new Map(pages.map((p) => [p.slug, p])) };
  }
  return bySlugCache.map;
}

function commitRow(c: GitCommit, bySlug: Map<string, PageEntry>): RecentRow {
  const changes: RecentRowChange[] = [];
  const seen = new Set<string>();
  for (const ch of c.changes) {
    const info = slugFromContentPath(ch.path);
    if (!info || seen.has(info.slug)) continue;
    seen.add(info.slug);
    const page = bySlug.get(info.slug);
    changes.push({
      slug: info.slug,
      name: page ? String(page.data.name ?? info.slug) : info.slug,
      collection: page?.collection ?? info.collection,
      deleted: ch.status === 'D' || !page,
    });
  }
  return {
    hash: c.hash,
    date: formatDate(c.time),
    time: timeFmt.format(new Date(c.time * 1000)),
    subject: c.subject,
    author: authorName(c),
    changes,
  };
}

export const RECENT_PER_PAGE = 50;

function fallbackRows(): RecentRow[] {
  return loadPages()
    .filter((p) => !p.virtual && p.data.updated)
    .map((p) => ({
      hash: '',
      date: updatedStr(p),
      subject: '',
      author: '',
      changes: [{ slug: p.slug, name: String(p.data.name ?? p.slug), collection: p.collection, deleted: false }],
      time: Date.parse(updatedStr(p)) || 0,
    }))
    .sort((a, b) => (b as any).time - (a as any).time)
    .map(({ time, ...row }: any) => ({ ...row, time: '' }) as RecentRow);
}

let rowsCache: { history: GitHistory; pages: PageEntry[]; rows: RecentRow[] } | null = null;

/** 最近の更新の全行（新しい順）。一度だけ変換してメモ化する（N-2） */
export function recentRows(): RecentRow[] {
  const h = loadHistory();
  const pages = loadPages();
  if (rowsCache && rowsCache.history === h && rowsCache.pages === pages) return rowsCache.rows;
  const bySlug = bySlugMap();
  const rows = h.commits.length ? h.commits.map((c) => commitRow(c, bySlug)) : fallbackRows();
  rowsCache = { history: h, pages, rows };
  return rows;
}

let oldestCache: { rows: RecentRow[]; oldest: RecentRow[] } | null = null;
function oldestFirstRows(): RecentRow[] {
  const rows = recentRows();
  if (!oldestCache || oldestCache.rows !== rows) {
    oldestCache = { rows, oldest: [...rows].reverse() };
  }
  return oldestCache.oldest;
}

export function recentTotalPages(): number {
  return Math.max(1, Math.ceil(recentRows().length / RECENT_PER_PAGE));
}

/**
 * 古い側から数えたチャンク（0始まり）の行を、新しい順で返す。
 * ページ分割は古い側から固定されるため、新しいコミットが増えても
 * 古いチャンクの内容は変わらない（N-2）。
 */
export function recentChunkRows(chunkIndex: number): RecentRow[] {
  const oldest = oldestFirstRows();
  const slice = oldest.slice(chunkIndex * RECENT_PER_PAGE, (chunkIndex + 1) * RECENT_PER_PAGE);
  return slice.reverse();
}

/**
 * URL 上のページ番号（1 = 最新、/recent/ 本体）で引く。
 * 最新ページは recentChunkRows(総ページ数-1) と同じ。
 */
export function recentPage(n: number): { rows: RecentRow[]; totalPages: number } {
  const totalPages = recentTotalPages();
  const chunkIndex = Math.min(Math.max(totalPages - n, 0), totalPages - 1);
  return { rows: recentChunkRows(chunkIndex), totalPages };
}

/** トップページ用の最近の更新（ページ単位、最新コミット） */
export function recentChanges(limit = 50): RecentChange[] {
  const h = loadHistory();
  const bySlug = bySlugMap();
  const out: RecentChange[] = [];
  const seen = new Set<string>();
  if (h.commits.length) {
    for (const c of h.commits) {
      for (const ch of c.changes) {
        const info = slugFromContentPath(ch.path);
        if (!info || seen.has(info.slug)) continue;
        const page = bySlug.get(info.slug);
        if (!page || page.virtual) continue;
        seen.add(info.slug);
        out.push({
          slug: info.slug,
          name: String(page.data.name ?? info.slug),
          collection: page.collection,
          date: formatDate(c.time),
          datetime: new Date(c.time * 1000).toISOString(),
          message: c.subject,
          hash: c.hash,
        });
        if (out.length >= limit) return out;
      }
    }
    return out;
  }
  return fallbackRows()
    .flatMap((r) => r.changes.map((ch) => ({
      slug: ch.slug,
      name: ch.name,
      collection: ch.collection,
      date: r.date,
      datetime: r.date,
      message: '',
      hash: '',
    })))
    .slice(0, limit);
}
