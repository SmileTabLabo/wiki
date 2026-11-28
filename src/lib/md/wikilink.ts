import { getGraph } from '../graph';
import { pageUrl, newPageUrl } from '../url.js';
import { sysAttr } from '../sysmark';
import { esc, type RenderContext } from './context';

/**
 * 内部リンク [[slug]] / [[slug|表示]] の inline 拡張（W-09）。
 * 正規表現は `[` と改行を含まず、長さ上限付き（NS-2）。
 * 転送は最終転送先へ解決し、未作成ページは赤リンク（新規作成画面行き）にする。
 */
export function wikilinkExtension(ctx: RenderContext) {
  return {
    name: 'wikilink',
    level: 'inline' as const,
    tokenizer(src: string) {
      const m = /^\[\[([^\[\]|\n]{1,64})(?:\|([^\[\]\n]*))?\]\]/.exec(src);
      if (!m) return undefined;
      return {
        type: 'wikilink',
        raw: m[0],
        slug: m[1].trim(),
        label: m[2] !== undefined ? m[2].trim() : undefined,
      };
    },
    renderer(token: any) {
      const g = getGraph();
      const target = g.redirectTo.get(token.slug) ?? token.slug;
      if (!ctx.links.includes(target)) ctx.links.push(target);
      const name = g.pageName(target);
      const label = token.label ?? name ?? token.slug;
      if (name !== undefined) {
        return `<a href="${pageUrl(target)}">${esc(label)}</a>`;
      }
      return `<a href="${newPageUrl(token.slug)}" class="redlink"${sysAttr}>${esc(label)}</a>`;
    },
  };
}

export const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  ok: { label: '動く', cls: 'status-ok' },
  partial: { label: '一部', cls: 'status-partial' },
  ng: { label: '動かない', cls: 'status-ng' },
  unknown: { label: '未確認', cls: 'status-unknown' },
};

/** 動作状態バッジ {{ok}} 等の inline 拡張 */
export function statusBadgeExtension() {
  return {
    name: 'statusbadge',
    level: 'inline' as const,
    tokenizer(src: string) {
      const m = /^\{\{(ok|partial|ng|unknown)\}\}/.exec(src);
      if (!m) return undefined;
      return { type: 'statusbadge', raw: m[0], key: m[1] };
    },
    renderer(token: any) {
      const s = STATUS_BADGE[token.key];
      return `<span class="status-badge ${s.cls}">${s.label}</span>`;
    },
  };
}
