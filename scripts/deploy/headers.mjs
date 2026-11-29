import { siteConfig } from '../../site.config.mjs';

/**
 * _headers の生成（W-19 / W-24）。
 * 本体サイト用と検索プロジェクト用をここで一元管理する。
 */

export function csp() {
  // 画像の配信元は組織のパスまで絞る（N-10、計画 W-24）
  const org = String(siteConfig.GITHUB_REPO).split('/')[0];
  const imgSrc = [
    "'self'",
    `https://cdn.jsdelivr.net/gh/${org}/`,
    `https://raw.githubusercontent.com/${org}/`,
  ];
  if (siteConfig.R2_PUBLIC_BASE) {
    try {
      imgSrc.push(new URL(siteConfig.R2_PUBLIC_BASE).origin);
    } catch {
      /* 不正な URL は無視 */
    }
  }
  const connectSrc = ["'self'"];
  try {
    connectSrc.push(new URL(siteConfig.SEARCH_ORIGIN).origin);
  } catch {
    /* 無視 */
  }
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    `img-src ${imgSrc.join(' ')}`,
    `connect-src ${connectSrc.join(' ')}`,
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** 本体サイト（Cloudflare Pages）の _headers */
export function siteHeaders() {
  return `/*
  Content-Security-Policy: ${csp()}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
`;
}

/** 検索プロジェクトの _headers（W-19） */
export function searchHeaders() {
  // 索引は公開データで、取得元は公開サイトと編集システムの 2 オリジンある。
  // ACAO は 1 値しか書けないため、公開データとして * にする（UI 監査）。
  return `/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60
  X-Content-Type-Options: nosniff
`;
}
