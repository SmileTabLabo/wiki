import { sysAttr } from '../sysmark';
import { iconSvg } from '../icons';
import { esc, type RenderContext } from './context';
import { LLM_TAG_AT_END_RE } from './llm';

const OPEN_RE = /^:::(warning|note|verify|collapse|sources)(?:\{([^}\n]*)\})?[ \t]*(?:\n|$)/;
const NESTED_OPEN_RE = /^:::(warning|note|collapse|sources)\b/;
const FENCE_RE = /^(`{3,}|~{3,})/;

interface LineIndex {
  /** 行頭の絶対位置（text の中での位置） */
  starts: number[];
  text: string;
  /** src の先頭が text のどこに対応するか */
  base: number;
}

/**
 * 行頭位置の索引を描画ごとに一度だけ作る（N-12）。
 * marked の tokenizer は残り全体（元文書の接尾辞）を受け取るので、
 * 最長の src で作った索引を接尾辞でも再利用する。
 */
function lineIndex(ctx: RenderContext, src: string): LineIndex {
  const roots = ((ctx as any)._lineRoots ??= []) as { src: string; starts: number[] }[];
  for (const root of roots) {
    if (src === root.src) return { starts: root.starts, text: root.src, base: 0 };
    if (src.length < root.src.length && root.src.endsWith(src)) {
      return { starts: root.starts, text: root.src, base: root.src.length - src.length };
    }
  }
  const starts = [0];
  for (let i = 0; i < src.length; i++) {
    if (src.charCodeAt(i) === 10) starts.push(i + 1);
  }
  roots.unshift({ src, starts });
  if (roots.length > 4) roots.length = 4;
  return { starts, text: src, base: 0 };
}

/**
 * 専用記法 :::name{arg} の block 拡張（W-09）。
 * 入れ子を数えて対応する閉じ ::: を探す。閉じの探索は行頭索引の上を
 * 一度だけ走査し、コードフェンスの中は数えない（N-12 / B-2）。
 * 閉じがなければ拡張を適用せず、開始行は通常の段落として描画され、
 * 警告だけが残る（B-4）。中身は同じ拡張で再帰的に解析する。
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
      const openLen = m[0].length;
      const idx = lineIndex(ctx, src);
      const absOpenEnd = idx.base + openLen;
      // openLen の直後にある行の番号（二分探索）
      let lo = 0;
      let hi = idx.starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (idx.starts[mid] < absOpenEnd) lo = mid + 1;
        else hi = mid;
      }
      let depth = 1;
      let fence: { ch: string; len: number } | null = null;
      let innerEnd = -1; // src 内の位置（閉じ行の先頭）
      let totalEnd = -1; // src 内の位置（閉じ行の末尾の次）
      for (let k = lo; k < idx.starts.length; k++) {
        const lineStart = idx.starts[k];
        if (lineStart >= idx.text.length && k > 0) break;
        const lineEnd = k + 1 < idx.starts.length ? idx.starts[k + 1] - 1 : idx.text.length;
        const trimmed = idx.text.slice(lineStart, lineEnd).trim();
        const fm = FENCE_RE.exec(trimmed);
        if (fence) {
          if (fm && fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
          continue;
        }
        if (fm) {
          fence = { ch: fm[1][0], len: fm[1].length };
          continue;
        }
        if (NESTED_OPEN_RE.test(trimmed)) {
          depth++;
        } else if (trimmed === ':::') {
          depth--;
          if (depth === 0) {
            innerEnd = lineStart - idx.base;
            const nextStart = k + 1 < idx.starts.length ? idx.starts[k + 1] : idx.text.length;
            totalEnd = nextStart - idx.base;
            break;
          }
        }
      }
      if (innerEnd < 0) {
        ctx.warn(`専用記法 :::${kind} の閉じ ::: がありません`);
        return undefined;
      }
      const inner = src.slice(openLen, innerEnd);
      const raw = src.slice(0, totalEnd);
      if (kind === 'sources') {
        const items: { text: string; llm: boolean }[] = [];
        for (const line of inner.split('\n')) {
          const t = line.trim();
          if (!t.startsWith('- ')) continue;
          let item = t.replace(/^- /, '');
          let llm = false;
          if (LLM_TAG_AT_END_RE.test(item)) {
            llm = true;
            item = item.replace(LLM_TAG_AT_END_RE, '').trim();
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
          return `<p class="verify-line"${sysAttr}><span class="stl-chip verify-badge"${sysAttr}>検証: ${esc(token.arg)}</span></p>\n`;
        case 'warning':
        case 'note': {
          const title = token.kind === 'warning' ? '警告' : '注記';
          const variant = token.kind === 'warning' ? 'stl-message--warning' : 'stl-message--notice';
          const icon = token.kind === 'warning' ? iconSvg('alert') : iconSvg('info');
          return `<div class="stl-message ${variant}"${sysAttr}><span class="stl-message-icon"${sysAttr}>${icon}</span><div class="stl-message-body"${sysAttr}><div class="stl-message-title"${sysAttr}>${title}</div>${this.parser.parse(token.tokens)}</div></div>\n`;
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
