/**
 * サイト設定（W-05）。配信先の差し替えはこのファイルの値（環境変数）で行う。
 * コード中に URL を直接書かず、src/lib/url.js の関数を通すこと。
 */

function str(name, fallback) {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function basePath(v) {
  let b = v || '/';
  if (!b.startsWith('/')) b = `/${b}`;
  if (!b.endsWith('/')) b = `${b}/`;
  return b;
}

function origin(v) {
  return String(v ?? '').replace(/\/+$/, '');
}

const bundledSearch = process.env.WIKI_SEARCH_BUNDLED === '1';

export const siteConfig = {
  /** 公開サイトのオリジン */
  SITE_ORIGIN: origin(str('SITE_ORIGIN', 'https://smiletablabo.pages.dev')),
  /** 基準パス（GitHub Pages のプロジェクトサイト等で接頭辞が付く場合） */
  SITE_BASE: basePath(str('SITE_BASE', '/')),
  /** 公開記事と索引を同じデプロイに含める。編集用の旧索引とは別の入口。 */
  SEARCH_BUNDLED: bundledSearch,
  SEARCH_ORIGIN: bundledSearch
    ? origin(str('SITE_ORIGIN', 'https://smiletablabo.pages.dev')) + basePath(str('SITE_BASE', '/')) + '_wiki-index'
    : origin(str('SEARCH_ORIGIN', 'https://stl-search.pages.dev')),
  /** 編集システムのオリジン。空なら公開サイトと同じオリジン */
  EDITOR_ORIGIN: origin(str('EDITOR_ORIGIN', 'https://stl-editor.smiletablabo.workers.dev')),
  /** コンテンツのリポジトリ */
  GITHUB_REPO: str('GITHUB_REPO', 'SmileTabLabo/wiki'),
  GITHUB_BRANCH: str('GITHUB_BRANCH', 'master'),
  /** メディアリポジトリの接頭辞（<接頭辞><sha256の先頭1桁> が実リポジトリ名） */
  MEDIA_REPO_PREFIX: str('MEDIA_REPO_PREFIX', 'SmileTabLabo/wiki-media-'),
  /** 20MB 超ファイルの R2 公開ベース URL（未設定なら台帳の r2 は解決できない） */
  R2_PUBLIC_BASE: origin(str('R2_PUBLIC_BASE', '')),
  /** 配信先の種類: cloudflare-pages | github-pages | r2（deploy.config.json と併用） */
  DEPLOY_TARGET: str('DEPLOY_TARGET', 'cloudflare-pages'),
};

export default siteConfig;
