import { Marked } from 'marked';
import { sanitize } from './sanitize';
import { sysAttr } from './sysmark';
import { createRenderContext, esc, stripTags } from './md/context';
import { directiveExtension } from './md/directives';
import { wikilinkExtension, statusBadgeExtension, STATUS_BADGE } from './md/wikilink';
import { footnoteDefExtension, footnoteRefExtension } from './md/footnote';
import { processTokenStream } from './md/llm';

export const STATUS_MAP: Record<string, { label: string; cls: string }> = {
  ...STATUS_BADGE,
  '': { label: '未確認', cls: 'status-unknown' },
};

export function headingIdBase(text: string): string {
  const base = text
    .replace(/<[^>]+>/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, s, l) => l ?? s)
    .replace(/[`*_~]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}\-_]/gu, '');
  return base;
}

export interface RenderedPage {
  html: string;
  toc: { depth: number; text: string; id: string }[];
  /** 全文索引用プレーンテキスト（サニタイズ済み HTML から作る） */
  text: string;
  /** 本文中の内部リンク先（転送解決後） */
  links: string[];
  warnings: string[];
}

const LLM_NOTICE_HTML =
  `<div class="llm-notice"${sysAttr}><span class="llm-notice-icon"${sysAttr}>i</span>この節は LLM によって書かれた内容を含んでいます。</div>\n`;

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function alignClass(align: string | null | undefined): string {
  if (align === 'left' || align === 'center' || align === 'right') return ` class="align-${align}"`;
  return '';
}

/**
 * 本文 Markdown を公開側 HTML へ変換する（W-09）。
 * 専用記法・内部リンク・脚注・<llm> はすべて marked の拡張で処理し、
 * コードブロック内は対象外になる。前処理とプレースホルダ置換は廃止した。
 */
export function renderMarkdown(
  body: string,
  opts: { reservedIds?: string[]; sanitize?: boolean } = {},
): RenderedPage {
  const ctx = createRenderContext(opts.reservedIds);
  const marked = new Marked({
    gfm: true,
    breaks: false,
    extensions: [
      directiveExtension(ctx),
      footnoteDefExtension(),
      wikilinkExtension(ctx),
      statusBadgeExtension(),
      footnoteRefExtension(ctx),
    ],
    renderer: {
      heading(token: any) {
        const inline = (this as any).parser.parseInline(token.tokens) as string;
        const id = ctx.claimHeadingId(headingIdBase(token.text ?? ''));
        if (token.depth === 2 || token.depth === 3) {
          ctx.toc.push({ depth: token.depth, text: stripTags(inline), id });
        }
        const notice = token.llmNotice ? LLM_NOTICE_HTML : '';
        return `<h${token.depth} id="${esc(id)}"${sysAttr}>${inline}</h${token.depth}>\n${notice}`;
      },
      table(token: any) {
        const header = token.header
          .map((c: any, i: number) => `<th${alignClass(token.align?.[i])}>${(this as any).parser.parseInline(c.tokens)}</th>`)
          .join('');
        const rows = token.rows
          .map(
            (r: any[]) =>
              `<tr>${r.map((c: any, i: number) => `<td${alignClass(token.align?.[i])}>${(this as any).parser.parseInline(c.tokens)}</td>`).join('')}</tr>`,
          )
          .join('');
        return `<table class="wikitable"><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table>\n`;
      },
    },
  });

  const tokens = marked.lexer(body ?? '');
  processTokenStream(tokens as any[], ctx);
  let html = marked.parser(tokens as any) as string;

  if (ctx.footnoteOrder.length) {
    const items = ctx.footnoteOrder
      .map((id) => {
        const def = ctx.footnoteDefs.get(id) ?? '';
        const defHtml = marked.parseInline(def) as string;
        return `<li id="fn-${esc(id)}"${sysAttr}>${defHtml} <a href="#fnref-${esc(id)}" class="footnote-back"${sysAttr}>↑</a></li>`;
      })
      .join('');
    html += `<div class="footnotes"${sysAttr}><hr /><ol>${items}</ol></div>`;
  }

  // ページ側で他要素とまとめて1回だけサニタイズする場合は sanitize: false（W-11）
  const clean = opts.sanitize === false ? html : sanitize(html);
  return {
    html: clean,
    toc: ctx.toc,
    text: htmlToText(clean),
    links: ctx.links,
    warnings: [...ctx.warnings],
  };
}
