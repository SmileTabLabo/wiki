import { loadPages, asArray } from '../lib/content';

/** 構造化検索索引（名称・型番・別名・マーキング・カテゴリ・種別） */
export function GET() {
  const entries = loadPages()
    .filter((p) => !p.virtual)
    .map((p) => ({
      slug: p.slug,
      name: String(p.data.name ?? p.slug),
      model: p.data.model ? String(p.data.model) : '',
      aliases: asArray(p.data.aliases).map(String),
      marking: p.data.marking ? String(p.data.marking) : '',
      categories: asArray(p.data.categories).map(String),
      collection: p.collection,
    }));
  return new Response(JSON.stringify(entries, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
