import sanitizeHtml from 'sanitize-html';
import { parseDocument } from 'htmlparser2';
import renderDom from 'dom-serializer';
import * as DomUtils from 'domutils';
import { SYS_NONCE } from './sysmark';

/**
 * 制限付き HTML のサニタイズ（W-10、仕様6章）。
 * 2段構成:
 *  1. htmlparser2 の前段: システム用 class の目印検査、id の接頭辞、
 *     img の src 制限、外部リンクの rel 強制、input の制限。
 *  2. sanitize-html: タグ・属性・class の許可リスト。
 */

/** 許可タグ: marked が生成するタグ + 仕様の許可 HTML */
export const ALLOWED_TAGS: string[] = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'ul', 'ol', 'li', 'blockquote',
  'pre', 'code', 'em', 'strong', 'del', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'hr', 'br', 'img', 'sup',
  'div', 'span', 'tfoot', 'caption', 'colgroup', 'col', 'details', 'summary',
  'ruby', 'rt', 'rp', 'sub', 'kbd', 'mark', 'figure', 'figcaption',
  'input',
];

/** 中身ごと除去するタグ */
export const DROP_WITH_CONTENT: string[] = ['script', 'style', 'iframe', 'form'];

/** 本文で使える class（タグごと） */
export const USER_CLASSES: Record<string, string[]> = {
  div: ['directive', 'directive-warning', 'directive-note', 'directive-title'],
  span: ['status-badge', 'status-ok', 'status-partial', 'status-ng', 'status-unknown'],
  table: ['wikitable'],
  td: ['align-left', 'align-center', 'align-right'],
  th: ['align-left', 'align-center', 'align-right'],
};

/** システム用の class。目印（data-stl-sys）がある要素にだけ残す */
export const SYSTEM_CLASSES: string[] = [
  'llm-notice', 'llm-notice-icon', 'llm-label',
  'verify-line', 'verify-badge',
  'footnotes', 'footnote-ref', 'footnote-back',
  'redlink', 'infobox', 'status-table', 'status-legend',
  'status-cell-ok', 'status-cell-partial', 'status-cell-ng', 'status-cell-unknown',
  'sources', 'sources-title', 'collapse-block', 'collapse-body',
];
const SYSTEM_SET = new Set(SYSTEM_CLASSES);

/** 論理メディアパス /m/<sha256>.<ext> の形 */
export const MEDIA_PATH_RE = /^\/m\/[0-9a-f]{64}\.[a-z0-9]{2,5}$/;

function prePass(html: string): string {
  const doc = parseDocument(html);
  const elements = DomUtils.findAll(() => true, doc.children);
  for (const el of elements) {
    const attribs = el.attribs ?? {};
    const marked = attribs['data-stl-sys'] === SYS_NONCE;
    if ('data-stl-sys' in attribs) delete attribs['data-stl-sys'];

    // システム用 class は目印がある要素だけに残す
    if (attribs.class) {
      const classes = attribs.class.split(/\s+/).filter(Boolean);
      const kept = classes.filter((c) => !SYSTEM_SET.has(c) || marked);
      if (kept.length) attribs.class = kept.join(' ');
      else delete attribs.class;
    }

    // id は目印がある要素だけそのまま。利用者の id には u- を付ける
    if (attribs.id && !marked) {
      attribs.id = `u-${attribs.id}`;
    }

    if (el.name === 'img') {
      const src = attribs.src ?? '';
      if (!MEDIA_PATH_RE.test(src)) delete attribs.src;
    }
    if (el.name === 'a') {
      const href = attribs.href ?? '';
      // バックスラッシュ（%5C にエンコードされた形も）は除去する
      if (/[\\\u0000-\u0020]/.test(href) || /%5c/i.test(href)) {
        delete attribs.href;
      } else if (/^https:\/\//i.test(href)) {
        attribs.rel = 'nofollow ugc noopener';
      }
    }
    if (el.name === 'input') {
      const ok = attribs.type === 'checkbox' && 'disabled' in attribs;
      if (!ok) DomUtils.removeElement(el);
    }
  }
  return renderDom(doc.children);
}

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
    input: ['type', 'checked', 'disabled'],
  },
  allowedClasses: {
    '*': [...SYSTEM_CLASSES],
    div: [...(USER_CLASSES.div ?? [])],
    span: [...(USER_CLASSES.span ?? [])],
    table: [...(USER_CLASSES.table ?? [])],
    td: [...(USER_CLASSES.td ?? [])],
    th: [...(USER_CLASSES.th ?? [])],
  },
  allowedSchemes: ['https'],
  allowedSchemesByTag: { img: ['https'] },
  allowProtocolRelative: false,
  nonTextTags: DROP_WITH_CONTENT,
  disallowedTagsMode: 'discard',
};

export function sanitize(html: string): string {
  return sanitizeHtml(prePass(html ?? ''), options);
}
