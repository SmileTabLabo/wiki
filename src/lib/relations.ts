import { asArray, type PageEntry } from './content';
// @ts-ignore JS モジュール
import { isValidSlug } from './slug.js';

/**
 * 関連として扱う frontmatter 項目（W-07）。
 * これ以外の項目は、値が slug と同じ文字列でも関連として数えない（B-7）。
 * 加えて `relations: [{type, target}]` の明示的な関連も受け付ける。
 * type は仕様6章の関連種別（搭載・内蔵・互換・代替・製造など）を表す文字列。
 */
export const RELATION_FIELDS: string[] = [
  'maker', 'manufacturer', 'series', 'soc', 'cpu', 'gpu', 'chipmaker',
  'target_device', 'target', 'developer', 'successor', 'predecessor',
  'related_soc', 'verified_targets',
];

export interface Relation {
  field: string;
  target: string;
}

/** 値が slug 形式かどうか（関連リンクとして扱えるか） */
export function isSlugValue(v: unknown): boolean {
  return typeof v === 'string' && isValidSlug(v);
}

/** ページの外向き関連を抽出する。slug 形式でない値は関連にしない */
export function extractRelations(page: PageEntry): Relation[] {
  const out: Relation[] = [];
  for (const field of RELATION_FIELDS) {
    for (const v of asArray(page.data[field])) {
      const s = String(v);
      if (isValidSlug(s) && s !== page.slug) out.push({ field, target: s });
    }
  }
  for (const r of asArray(page.data.relations)) {
    if (r && typeof r === 'object' && typeof r.target === 'string') {
      const target = r.target;
      if (isValidSlug(target) && target !== page.slug) {
        out.push({ field: `relations:${String(r.type ?? '')}`, target });
      }
    }
  }
  return out;
}
