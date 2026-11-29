/**
 * URL の生成関数（W-05）。サイト内の URL はすべてここで作る。
 * 文字列でパスを組み立てる箇所をなくし、基準パス（SITE_BASE）の付け忘れを防ぐ。
 */
import { siteConfig } from '../../site.config.mjs';

const BASE = siteConfig.SITE_BASE;
const enc = encodeURIComponent;

/** ページの URL。page は所属ページ一覧のページ番号（1始まり） */
export function pageUrl(slug, opts = {}) {
  const page = opts.page ?? 1;
  if (page > 1) return `${BASE}${enc(slug)}/p/${page}/`;
  return `${BASE}${enc(slug)}/`;
}

/** カテゴリの全件一覧（子孫カテゴリ含む）の URL */
export function allMembersUrl(slug, page = 1) {
  if (page > 1) return `${BASE}${enc(slug)}/all/${page}/`;
  return `${BASE}${enc(slug)}/all/`;
}

/** 最近の更新の URL */
export function recentUrl(page = 1) {
  if (page > 1) return `${BASE}recent/p/${page}/`;
  return `${BASE}recent/`;
}

/** 参照元の全件一覧の URL（2ページ目以降は /backlinks/<n>/） */
export function backlinksUrl(slug, page = 1) {
  if (page > 1) return `${BASE}${enc(slug)}/backlinks/${page}/`;
  return `${BASE}${enc(slug)}/backlinks/`;
}

/** 配布物一覧の URL（2ページ目以降は /project/p/<n>/） */
export function projectListUrl(page = 1) {
  if (page > 1) return `${BASE}project/p/${page}/`;
  return `${BASE}project/`;
}

/** サイト内の静的アセット（先頭の / は付けない） */
export function assetUrl(p) {
  return `${BASE}${String(p).replace(/^\/+/, '')}`;
}

/** 検索用プロジェクトの URL */
export function searchUrl(p) {
  return `${siteConfig.SEARCH_ORIGIN}/${String(p).replace(/^\/+/, '')}`;
}

/** 検索ページ自体（本体側）の URL */
export function searchPageUrl(query) {
  const q = query ? `?q=${enc(query)}` : '';
  return `${BASE}search/${q}`;
}

/** 編集画面の URL（編集側はハッシュルーティング。collection が必須） */
export function editUrl(collection, slug) {
  return `${siteConfig.EDITOR_ORIGIN}/admin/#/edit/${enc(collection)}/${enc(slug)}`;
}

/** 新規作成画面の URL（赤リンクの行き先。slug は事前入力として渡す） */
export function newPageUrl(slug) {
  return `${siteConfig.EDITOR_ORIGIN}/admin/#/new?slug=${enc(slug)}`;
}

/** GitHub 上のファイル履歴の URL */
export function historyUrl(contentPath) {
  return `https://github.com/${siteConfig.GITHUB_REPO}/commits/${siteConfig.GITHUB_BRANCH}/${contentPath}`;
}

/** GitHub 上のコミットの URL */
export function commitUrl(sha) {
  return `https://github.com/${siteConfig.GITHUB_REPO}/commit/${sha}`;
}

export { siteConfig };
