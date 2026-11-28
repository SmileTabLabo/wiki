import { sysAttr } from '../sysmark';
import { esc, type RenderContext } from './context';

const OPEN_RE = /^:::(warning|note|verify|collapse|sources)(?:\{([^}\n]*)\})?[ \t]*(?:\n|$)/;
const NESTED_OPEN_RE = /^:::(warning|note|collapse|sources)\b/;

/**
 * 専用記法 :::name{arg} の block 拡張（W-09）。
 * 入れ子を数えて対応する閉じ ::: を探す。閉じがなければ拡張を適用せず、
 * 開始行は通常の段落として描画され、警告だけが残る（B-4）。
 * 中身は同じ拡張で再帰的に解析する。
 */
export function directiveExtension(ctx: RenderContext) {
  return {
    name: 'directive',
    level: 'block' as const,
    // start() は付けない（marked が残り全体へ繰り返し呼ぶため遅くなる）
    tokenizer(src: string) {
      const m = OPEN_RE.exec(src);
      if (!m) return undefined;
      const kind = m[1];
      const arg = (m[2] ?? '').trim();
      if (kind === 'verify') {
        return { type: 'directive', raw: m[0], kind, arg };
      }
      const rest = src.slice(m[0].length);
      const lines = rest.split('\n');
      let depth = 1;
      let consumed = 0;
      let innerEnd = -1;
      let totalEnd = -1;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        // 行の占有長（後ろの改行を含む。最終行は改行なし）
        const lineLen = line.length + (i < lines.length - 1 ? 1 : 0);
        if (NESTED_OPEN_RE.test(trimmed)) {
          depth++;
        } else if (trimmed === ':::') {
          depth--;
          if (depth === 0) {
            innerEnd = consumed;
            totalEnd = consumed + lineLen;
            break;
          }
        }
        consumed += lineLen;
      }
      if (innerEnd < 0) {
        ctx.warn(`専用記法 :::${kind} の閉じ ::: がありません`);
        return undefined;
      }
      const inner = rest.slice(0, innerEnd);
      const raw = src.slice(0, m[0].length + totalEnd);
      if (kind === 'sources') {
        const items: { text: string; llm: boolean }[] = [];
        for (const line of inner.split('\n')) {
          const t = line.trim();
          if (!t.startsWith('- ')) continue;
          let item = t.replace(/^- /, '');
          let llm = false;
          if (/<llm>\s*$/i.test(item)) {
            llm = true;
            item = item.replace(/<llm>\s*$/i, '').trim();
          }
          items.push({ text: item, llm });
        }
        return {
          type: 'directive',
          raw,
          kind,
          arg,
          itemTokens: items.map((it) => ({ llm: it.llm, tokens: this.lexer.inlineTokens(it.text) })),
        };
      }
      return { type: 'directive', raw, kind, arg, tokens: this.lexer.blockTokens(inner) };
    },
    renderer(token: any) {
      switch (token.kind) {
        case 'verify':
          return `<p class="verify-line"${sysAttr}><span class="verify-badge"${sysAttr}>検証: ${esc(token.arg)}</span></p>\n`;
        case 'warning':
        case 'note': {
          const title = token.kind === 'warning' ? '警告' : '注記';
          return `<div class="directive directive-${token.kind}"><div class="directive-title">${title}</div>${this.parser.parse(token.tokens)}</div>\n`;
        }
        case 'collapse':
          return `<details class="collapse-block"${sysAttr}><summary>${esc(token.arg || '詳細')}</summary><div class="collapse-body"${sysAttr}>${this.parser.parse(token.tokens)}</div></details>\n`;
        case 'sources': {
          const items = token.itemTokens
            .map(
              (it: any) =>
                `<li>${this.parser.parseInline(it.tokens)}${it.llm ? ` <span class="llm-label"${sysAttr}>LLM</span>` : ''}</li>`,
            )
            .join('');
          return `<div class="sources"${sysAttr}><div class="sources-title"${sysAttr}>出典</div><ul>${items}</ul></div>\n`;
        }
        default:
          return '';
      }
    },
  };
}
