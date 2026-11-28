import type { PageEntry } from './content';
// @ts-ignore JS モジュール
import { isValidSlug } from './slug.js';
// @ts-ignore JS モジュール（共有中核）
import { extractRelationsFromData } from './graph-core.js';

/**
 * 関連として扱う frontmatter 項目（W-07）。
 * これ以外の項目は、値が slug と同じ文字列でも関連として数えない（B-7）。
 * 加えて `relations: [{type, target}]` の明示的な関連も受け付ける。
 * type は仕様6章の関連種別（搭載・内蔵・互換・代替・製造など）を表す文字列。
 */
// @ts-ignore JS モジュール（索引生成スクリプトと共有）
import { RELATION_FIELDS } from './relation-fields.js';
export { RELATION_FIELDS };

export interface Relation {
  field: string;
  target: string;
}

/** 値が slug 形式かどうか（関連リンクとして扱えるか） */
export function isSlugValue(v: unknown): boolean {
  return typeof v === 'string' && isValidSlug(v);
}

/** ページの外向き関連を抽出する。slug 形式でない値は関連にしない（正本は graph-core.js、N-22） */
export function extractRelations(page: PageEntry): Relation[] {
  return extractRelationsFromData(page.slug, page.data) as Relation[];
}
