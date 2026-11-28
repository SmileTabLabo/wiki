import { execSync } from 'node:child_process';
import path from 'node:path';
import { loadPages, updatedStr, type PageEntry } from './content';

/**
 * ビルド時に git 履歴から content/ 配下ファイルの最終コミットを得る（仕様12章）。
 * git が使えない環境（リポジトリでない、git 未インストール等）では例外にせず
 * 空の結果を返し、呼び出し側が frontmatter の updated へフォールバックする。
 */

export interface FileCommit {
  /** リポジトリルートからの相対パス */
  path: string;
  /** ISO日時 */
  date: string;
  /** コミットメッセージ先頭行 */
  message: string;
  hash: string;
}

export interface RecentChange {
  slug: string;
  name: string;
  collection: string;
  /** 表示用日時（YYYY-MM-DD） */
  date: string;
  /** ISO日時（ソート用） */
  datetime: string;
  /** コミットメッセージ先頭行。frontmatter フォールバック時は空 */
  message: string;
  hash: string;
}

let cache: Map<string, FileCommit> | null = null;

function git(args: string, cwd: string): string {
  return execSync(`git ${args}`, {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 32 * 1024 * 1024,
  });
}

/** content/<collection>/<slug>.md 形式のパスから slug を取り出す */
function slugFromContentPath(p: string): string | null {
  const m = p.replace(/\\/g, '/').match(/(?:^|\/)content\/[^/]+\/([^/]+)\.md$/);
  return m ? m[1] : null;
}

export function loadGitHistory(): Map<string, FileCommit> {
  if (cache) return cache;
  cache = new Map();
  try {
    const cwd = process.cwd();
    const repoRoot = git('rev-parse --show-toplevel', cwd).trim();
    // フィールド区切り \x1f でヘッダ行を識別し、行単位でパースする。
    // --name-only のファイル一覧はヘッダ行の「後」に続くため、レコード単位で
    // 区切るとファイルが次のコミット側へずれる。行ストリームで処理すること。
    const raw = git(
      'log --format=%H%x1f%cI%x1f%s --name-only -- content/',
      repoRoot,
    );
    let current: { hash: string; date: string; message: string } | null = null;
    for (const line of raw.split('\n')) {
      if (line.includes('\x1f')) {
        const [hash, date, message] = line.split('\x1f');
        current = hash && date ? { hash, date, message: message ?? '' } : null;
        continue;
      }
      const file = line.trim();
      if (!file || !current) continue;
      // git log は新しい順なので、最初に現れたものがそのファイルの最終コミット
      if (!cache.has(file)) cache.set(file, { path: file, ...current });
    }
    // content パスはリポジトリルート相対。slug でも引けるよう別名も登録する
    for (const [p, c] of [...cache.entries()]) {
      const slug = slugFromContentPath(p);
      if (slug && !cache.has(`slug:${slug}`)) cache.set(`slug:${slug}`, c);
    }
  } catch {
    // git が使えない環境: 空のまま（フォールバックは呼び出し側）
    cache = new Map();
  }
  return cache;
}

/** ページの最終コミット（無ければ null） */
export function lastCommitForPage(page: PageEntry): FileCommit | null {
  const hist = loadGitHistory();
  return hist.get(`slug:${page.slug}`) ?? null;
}

/** ページの最終更新日表示: git の最終コミット日時を優先し、無ければ frontmatter の updated */
export function pageUpdatedStr(page: PageEntry): string {
  const c = lastCommitForPage(page);
  if (c) return c.date.slice(0, 10);
  return updatedStr(page);
}

/**
 * 最近の更新一覧。git 履歴があればコミット日時順（要約=コミットメッセージ先頭行）、
 * 無ければ frontmatter の updated 日付順にフォールバックする。
 */
export function recentChanges(limit = 50): RecentChange[] {
  const pages = loadPages().filter((p) => !p.virtual);
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  const hist = loadGitHistory();
  const fromGit: RecentChange[] = [];
  const seen = new Set<string>();
  for (const c of hist.values()) {
    const slug = slugFromContentPath(c.path);
    if (!slug || seen.has(slug)) continue;
    const page = bySlug.get(slug);
    if (!page) continue;
    seen.add(slug);
    fromGit.push({
      slug,
      name: String(page.data.name ?? slug),
      collection: page.collection,
      date: c.date.slice(0, 10),
      datetime: c.date,
      message: c.message,
      hash: c.hash,
    });
  }
  if (fromGit.length > 0) {
    return fromGit.sort((a, b) => b.datetime.localeCompare(a.datetime)).slice(0, limit);
  }
  const deduped = [...new Map(pages.map((p) => [p.slug, p])).values()];
  return deduped
    .filter((p) => p.data.updated)
    .map((p) => ({
      slug: p.slug,
      name: String(p.data.name ?? p.slug),
      collection: p.collection,
      date: updatedStr(p),
      datetime: updatedStr(p),
      message: '',
      hash: '',
    }))
    .sort((a, b) => b.datetime.localeCompare(a.datetime))
    .slice(0, limit);
}
