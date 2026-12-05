import { SLUG_RE, RESERVED_SLUGS, slugProblem } from '../slug.js';
import { LIMITS, STATUS_MAP_VALUES, checkBodyLimits, checkFrontMatterLimits } from '../limits.js';

/**
 * 共有検証ルール（W-29）。
 * 編集バックエンドと公開側で同じ規則を使うため、規則は「データ」と
 * 「純粋な検査関数」としてここに置く。依存パッケージは持たない
 * （yaml や sanitize-html には依存しない。入力はパース済みの値）。
 */

export const RULES = {
  slugPattern: SLUG_RE.source,
  reservedSlugs: [...RESERVED_SLUGS],
  limits: { ...LIMITS },
  statusMapValues: [...STATUS_MAP_VALUES],

  /** サニタイズの許可タグ（W-10） */
  allowedTags: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'ul', 'ol', 'li', 'blockquote',
    'pre', 'code', 'em', 'strong', 'del', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
    'hr', 'br', 'img', 'sup',
    'div', 'span', 'tfoot', 'caption', 'colgroup', 'col', 'details', 'summary',
    'ruby', 'rt', 'rp', 'sub', 'kbd', 'mark', 'figure', 'figcaption',
    'input', 'svg', 'path', 'g',
  ],
  /** 中身ごと除去するタグ */
  dropWithContent: ['script', 'style', 'iframe', 'form'],
  /** 本文で使える class（タグごと） */
  userClasses: {
    div: ['directive', 'directive-warning', 'directive-note', 'directive-title'],
    span: ['status-badge', 'status-ok', 'status-partial', 'status-ng', 'status-unknown'],
    table: ['wikitable'],
    td: ['align-left', 'align-center', 'align-right'],
    th: ['align-left', 'align-center', 'align-right'],
  },
  /** システム用の class（目印がある要素にだけ残す） */
  systemClasses: [
    'llm-notice', 'llm-notice-icon', 'llm-label',
    'verify-line', 'verify-badge',
    'footnotes', 'footnote-ref', 'footnote-back',
    'redlink', 'infobox', 'status-table', 'status-legend',
    'status-cell-ok', 'status-cell-partial', 'status-cell-ng', 'status-cell-unknown',
    'sources', 'sources-title', 'collapse-block', 'collapse-body',
    'stl-message', 'stl-message--notice', 'stl-message--warning', 'stl-message--error',
    'stl-message--success', 'stl-message-icon', 'stl-message-body', 'stl-message-title',
    'stl-table-wrap', 'stl-chip', 'media-missing', 'stl-pagination',
    'mw-heading', 'mw-heading2', 'mw-heading3', 'mw-heading4', 'mw-heading5', 'mw-heading6',
    'mw-editsection', 'mw-editsection-bracket', 'mw-editsection-icon', 'mw-editsection-label', 'mw-category-generated',
    'mw-category', 'mw-category-columns', 'mw-category-group',
    'mw-category-tree', 'mw-category-tree-toggle', 'mw-category-tree-has-children',
    'mw-category-tree-count',
  ],
  /** 論理メディアパス /m/<sha256>.<ext> の形 */
  mediaPathPattern: '^\\/m\\/[0-9a-f]{64}\\.[a-z0-9]{2,5}$',
};

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** slug の検査。問題があれば文字列、なければ null */
export function checkSlug(slug) {
  return slugProblem(slug);
}

/**
 * パース済み frontmatter の検査。問題の配列を返す。
 * slug 本体の検査は呼び出し側が checkSlug で行う。
 */
export function checkFrontMatter(data) {
  const problems = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['front matter はマッピングでなければなりません'];
  }
  for (const field of ['categories', 'parents']) {
    for (const v of asList(data[field])) {
      const p = slugProblem(String(v));
      if (p) problems.push(`${field} の値が不正です: ${p}`);
    }
  }
  if (data.status_map !== undefined) {
    if (!data.status_map || typeof data.status_map !== 'object' || Array.isArray(data.status_map)) {
      problems.push('status_map はマッピングでなければなりません');
    }
  }
  // status_map の値そのものの検査は checkFrontMatterLimits（limits.js）が担う
  problems.push(...checkFrontMatterLimits(data));
  return problems;
}

/** 本文の検査（上限のみ） */
export function checkBody(body) {
  return checkBodyLimits(body);
}
