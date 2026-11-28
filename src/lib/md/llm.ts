import type { RenderContext } from './context';

/** 見出し直下の <llm> マーカーとして認める形（表記揺れを含む） */
export const LLM_TAG_RE = /^<\s*llm\s*\/?>$/i;
/** 行末の <llm> マーカー（出典の項目末尾など、N-21） */
export const LLM_TAG_AT_END_RE = /<\s*llm\s*\/?>\s*$/i;
/** <llm で始まる類似タグ（マーカー以外の位置に現れたもの） */
const LLM_LIKE_RE = /^<\s*llm(?=[\s/>])/i;

function isLlmLikeHtml(raw: string): boolean {
  return LLM_LIKE_RE.test(raw.trim());
}

/** インライン HTML トークン列から <llm> 類を取り除く */
function stripInlineLlm(tokens: any[], ctx: RenderContext): any[] {
  const out: any[] = [];
  for (const t of tokens) {
    if (t.type === 'html' && isLlmLikeHtml(t.raw)) {
      ctx.warn('<llm> は節の見出し直下でのみ使えます（除去しました）');
      continue;
    }
    if (Array.isArray(t.tokens)) t.tokens = stripInlineLlm(t.tokens, ctx);
    out.push(t);
  }
  return out;
}

/** block の子トークンを再帰的に処理する（引用・リスト内） */
function processChildren(tokens: any[], ctx: RenderContext): any[] {
  const out: any[] = [];
  for (const t of tokens) {
    if (t.type === 'html' && isLlmLikeHtml(t.raw)) {
      ctx.warn('<llm> は節の見出し直下でのみ使えます（除去しました）');
      continue;
    }
    if (t.type === 'footnotedef') {
      ctx.footnoteDefs.set(t.id, t.text);
      continue;
    }
    if (Array.isArray(t.tokens)) t.tokens = processChildren(t.tokens, ctx);
    out.push(t);
  }
  return out;
}

/**
 * トークン列の走査（W-09）:
 * - 脚注定義を収集し、本文からは取り除く。
 * - depth=2 の見出しの直後（空行可）にある <llm> を告知フラグに変える。
 * - それ以外の位置の <llm> 類は取り除いて警告する（NS-8）。
 */
export function processTokenStream(tokens: any[], ctx: RenderContext): void {
  const removed = new Set<number>();

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (removed.has(i)) continue;

    if (t.type === 'footnotedef') {
      ctx.footnoteDefs.set(t.id, t.text);
      removed.add(i);
      continue;
    }

    if (t.type === 'heading' && t.depth === 2) {
      let j = i + 1;
      while (j < tokens.length && tokens[j].type === 'space') j++;
      const nxt = tokens[j];
      if (nxt && nxt.type === 'html' && LLM_TAG_RE.test(nxt.raw.trim())) {
        t.llmNotice = true;
        removed.add(j);
      }
    }

    if (t.type === 'html' && isLlmLikeHtml(t.raw)) {
      ctx.warn('<llm> は節の見出し直下でのみ使えます（除去しました）');
      removed.add(i);
      continue;
    }

    if (Array.isArray(t.tokens)) {
      t.tokens = t.type === 'paragraph' || t.type === 'heading'
        ? stripInlineLlm(t.tokens, ctx)
        : processChildren(t.tokens, ctx);
    }
    // リスト項目は token.items に子を持つ
    if (Array.isArray(t.items)) {
      for (const item of t.items) {
        if (Array.isArray(item.tokens)) item.tokens = processChildren(item.tokens, ctx);
      }
    }
  }

  const kept = tokens.filter((_, i) => !removed.has(i));
  tokens.length = 0;
  tokens.push(...kept);
}
