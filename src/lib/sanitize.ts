import sanitizeHtml from 'sanitize-html';

/**
 * 制限付き HTML のサニタイズ（仕様6章）。
 * marked 変換後の HTML に適用する。テスト可能な純関数として切り出す。
 */

/** 許可タグ: marked が生成するタグ + 仕様の許可 HTML */
export const ALLOWED_TAGS: string[] = [
  // marked 生成
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'ul', 'ol', 'li', 'blockquote',
  'pre', 'code', 'em', 'strong', 'del', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'hr', 'br', 'img', 'sup',
  // 仕様の許可 HTML
  'div', 'span', 'tfoot', 'caption', 'colgroup', 'col', 'details', 'summary',
  'ruby', 'rt', 'rp', 'sub', 'kbd', 'mark', 'figure', 'figcaption',
];

/** 中身ごと除去するタグ（それ以外はタグを外してテキストを残す） */
export const DROP_WITH_CONTENT: string[] = ['script', 'style', 'iframe', 'form'];

/**
 * class 許可リスト。自前レンダラ・infobox・global.css・各ページで使うクラスを洗い出したもの。
 * これ以外の class は除去する。
 */
export const ALLOWED_CLASSES: string[] = [
  // render.ts の専用記法・脚注・バッジ
  'wikitable', 'infobox', 'directive', 'directive-warning', 'directive-note', 'directive-title',
  'sources', 'sources-title', 'llm-notice', 'llm-notice-icon', 'llm-label',
  'verify-line', 'verify-badge', 'collapse-block', 'collapse-body',
  'footnotes', 'footnote-ref', 'footnote-back',
  'status-badge', 'status-ok', 'status-partial', 'status-ng', 'status-unknown',
  'redlink',
  // infobox.ts の動作状況表
  'status-table', 'status-legend', 'status-cell-ok', 'status-cell-partial', 'status-cell-ng', 'status-cell-unknown',
  // BaseLayout / ページ側で使うクラス（本文 HTML に混ざっても壊れないよう許可）
  'site-header', 'site-logo', 'site-logo-mark', 'site-search', 'search-suggestions', 'sug-meta',
  'header-links', 'layout', 'sidebar-left', 'sidebar-right', 'main-column', 'article',
  'page-tabs', 'active', 'category-bar', 'cat-label', 'site-footer',
  'toc', 'toc-list', 'toc-h3', 'mw-section-heading', 'mw-section-body', 'mobile-section-toggle',
  'hidden', 'open',
];

const options: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    '*': ['class', 'id'],
    a: ['href', 'title', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
    col: ['span'],
    details: ['open'],
  },
  allowedClasses: { '*': ALLOWED_CLASSES },
  // https のみ許可。相対 URL（/ 始まり・# 始まり）はスキームが無いので通る。
  // http: / javascript: 等は href/src ごと除去される。
  allowedSchemes: ['https'],
  allowedSchemesByTag: { img: ['https'] },
  allowProtocolRelative: false,
  nonTextTags: DROP_WITH_CONTENT,
  // <llm> は許可リストに入れない（仕様: 公開側で除去前提）
  disallowedTagsMode: 'discard',
};

export function sanitize(html: string): string {
  return sanitizeHtml(html ?? '', options);
}
