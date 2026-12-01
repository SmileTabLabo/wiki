import { Marked } from 'marked';
import { sanitize } from './sanitize';
import { sysAttr } from './sysmark';
import { createRenderContext, esc, stripTags } from './md/context';
import { directiveExtension } from './md/directives';
import { wikilinkExtension, statusBadgeExtension, STATUS_BADGE } from './md/wikilink';
import { footnoteDefExtension, footnoteRefExtension } from './md/footnote';
import { processTokenStream } from './md/llm';
import { iconSvg } from './icons';

export const STATUS_MAP: Record<string, { label: string; cls: string }> = {
  ...STATUS_BADGE,
  '': { label: '未確認', cls: 'status-unknown' },
};

/**
 * 見出し id の元になる文字列。入力はタグ除去済みの表示テキスト。
 * 生 Markdown への正規表現は `[` 連続で二乗になるため使わない（N-12）。
 * 結合文字（\p{M}）は落とさない（NS-9 の残り）。
 */
export function headingIdBase(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{M}\p{N}\-_]/gu, '');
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
  `<div class="stl-message stl-message--notice llm-notice"${sysAttr}><span class="stl-message-icon"${sysAttr}>${iconSvg('info')}</span><div class="stl-message-body"${sysAttr}>この節は LLM によって書かれた内容を含んでいます。</div></div>\n`;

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
  opts: { reservedIds?: string[]; sanitize?: boolean; sectionEditBase?: string } = {},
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
        const id = ctx.claimHeadingId(headingIdBase(stripTags(inline)));
        if (token.depth === 2 || token.depth === 3) {
          ctx.toc.push({ depth: token.depth, text: stripTags(inline), id });
        }
        const notice = token.llmNotice ? LLM_NOTICE_HTML : '';
        // 節の編集リンクは MediaWiki と同じ形にする（C-6）: 見出し要素の外（直後）に置き、
        // 括弧は mw-editsection-bracket に分けて、リンク文字列は「編集」だけにする。
        // モバイル（Minerva）ではアイコンだけのボタンになるため、Codex の edit アイコンを
        // mw-editsection-icon に入れておく（表示の出し分けは content.css 側、M-SEC-4）
        const editLink =
          opts.sectionEditBase && token.depth >= 2 && token.depth <= 6
            ? `<span class="mw-editsection"${sysAttr}><span class="mw-editsection-bracket"${sysAttr}>[</span><a href="${esc(opts.sectionEditBase)}?section=${encodeURIComponent(id)}" title="節を編集: ${esc(stripTags(inline))}"${sysAttr}><span class="mw-editsection-icon"${sysAttr}>${iconSvg('edit')}</span><span class="mw-editsection-label"${sysAttr}>編集</span></a><span class="mw-editsection-bracket"${sysAttr}>]</span></span>`
            : '';
        const headingHtml = `<h${token.depth} id="${esc(id)}"${sysAttr}>${inline}</h${token.depth}>${editLink}`;
        // H1 はレイアウト側の見出しなので包まない。本文の H2〜H6 を mw-heading で包む
        if (token.depth >= 2 && token.depth <= 6) {
          return `<div class="mw-heading mw-heading${token.depth}"${sysAttr}>${headingHtml}</div>\n${notice}`;
        }
        return `${headingHtml}\n${notice}`;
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
        return `<div class="stl-table-wrap" role="region" tabindex="0" aria-label="表"${sysAttr}><table class="wikitable"><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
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
        return `<li id="fn-${esc(id)}"${sysAttr}><b><a href="#fnref-${esc(id)}" class="footnote-back" aria-label="元の位置に戻る"${sysAttr}>^</a></b> ${defHtml}</li>`;
      })
      .join('');
    const fnId = ctx.claimHeadingId('脚注');
    ctx.toc.push({ depth: 2, text: '脚注', id: fnId });
    html += `<div class="mw-heading mw-heading2"${sysAttr}><h2 id="${esc(fnId)}"${sysAttr}>脚注</h2></div><div class="footnotes"${sysAttr}><ol>${items}</ol></div>`;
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
