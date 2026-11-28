import path from 'node:path';
import { loadPages, updatedStr, type PageEntry } from './content';
// @ts-ignore JS モジュール
import { collectHistory, type GitHistory, type GitCommit } from './gitlog-core.js';

/**
 * git 履歴（W-15）。収集の中核は gitlog-core.js。
 * 日付は unix 秒で比較し、表示だけ Asia/Tokyo で整形する。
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

let historyCache: GitHistory | null = null;

export function loadHistory(): GitHistory {
  if (historyCache) return historyCache;
  historyCache = collectHistory({
    cwd: process.cwd(),
    cacheFile: path.join(process.cwd(), '.cache/gitlog.json'),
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

/** unix 秒 → YYYY-MM-DD（Asia/Tokyo） */
export function formatDate(unixSec: number): string {
  const parts = dateFmt.formatToParts(new Date(unixSec * 1000));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function slugFromContentPath(p: string): { collection: string; slug: string } | null {
  const m = p.replace(/\\/g, '/').match(/(?:^|\/)content\/([^/]+)\/([^/]+)\.md$/);
  return m ? { collection: m[1], slug: m[2] } : null;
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

/** ページの最終更新日表示: git の最終コミット日時を優先し、無ければ frontmatter の updated */
export function pageUpdatedStr(page: PageEntry): string {
  const h = loadHistory();
  const f = h.files[page.path];
  if (f) return formatDate(f.time);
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

function commitRow(c: GitCommit): RecentRow {
  const bySlug = new Map(loadPages().map((p) => [p.slug, p]));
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
    .map(({ time, ...row }: any) => row as RecentRow);
}

export function recentRows(): RecentRow[] {
  const h = loadHistory();
  if (h.commits.length) return h.commits.map(commitRow);
  return fallbackRows();
}

export function recentPage(n: number): { rows: RecentRow[]; totalPages: number } {
  const all = recentRows();
  const totalPages = Math.max(1, Math.ceil(all.length / RECENT_PER_PAGE));
  return { rows: all.slice((n - 1) * RECENT_PER_PAGE, n * RECENT_PER_PAGE), totalPages };
}

/** トップページ用の最近の更新（ページ単位、最新コミット） */
export function recentChanges(limit = 50): RecentChange[] {
  const h = loadHistory();
  const pages = loadPages().filter((p) => !p.virtual);
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  const out: RecentChange[] = [];
  const seen = new Set<string>();
  if (h.commits.length) {
    for (const c of h.commits) {
      for (const ch of c.changes) {
        const info = slugFromContentPath(ch.path);
        if (!info || seen.has(info.slug)) continue;
        const page = bySlug.get(info.slug);
        if (!page) continue;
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
