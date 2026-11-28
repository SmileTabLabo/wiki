import { sysAttr } from '../sysmark';
import { esc, type RenderContext } from './context';

/**
 * 脚注（W-09）。定義は1行で完結する block 拡張、参照は inline 拡張。
 * 定義はトークン列の走査（llm.ts の processTokenStream）で収集してから描画する。
 * 番号は参照の出現順に振る。
 */
export function footnoteDefExtension() {
  return {
    name: 'footnotedef',
    level: 'block' as const,
    // start() は付けない: marked は各位置で残り全体に対して呼ぶため、
    // 走査が二乗オーダーになり最悪ケースが遅くなる（実測で確認）
    tokenizer(src: string) {
      const m = /^\[\^([^\]\n]{1,64})\]:[ \t]*([^\n]*)(?:\n|$)/.exec(src);
      if (!m) return undefined;
      return { type: 'footnotedef', raw: m[0], id: m[1], text: m[2].trim() };
    },
    renderer() {
      return '';
    },
  };
}

export function footnoteRefExtension(ctx: RenderContext) {
  return {
    name: 'footnoteref',
    level: 'inline' as const,
    tokenizer(src: string) {
      const m = /^\[\^([^\]\n]{1,64})\]/.exec(src);
      if (!m) return undefined;
      return { type: 'footnoteref', raw: m[0], id: m[1] };
    },
    renderer(token: any) {
      const id: string = token.id;
      if (!ctx.footnoteDefs.has(id)) {
        return `<sup>[${esc(id)}]</sup>`;
      }
      if (!ctx.footnoteOrder.includes(id)) ctx.footnoteOrder.push(id);
      const num = ctx.footnoteOrder.indexOf(id) + 1;
      return `<sup class="footnote-ref" id="fnref-${esc(id)}"${sysAttr}><a href="#fn-${esc(id)}">[${num}]</a></sup>`;
    },
  };
}
