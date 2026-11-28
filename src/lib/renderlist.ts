import fs from 'node:fs';

/**
 * 差分ビルド時の描画対象リスト（W-20）。
 * 環境変数 STL_RENDER_LIST が JSON 配列ファイルへのパスを指すときだけ有効。
 * キー: page:<slug> / catpage:<slug>:<n> / catall:<slug>:<n> /
 *       recent:<古い側からのチャンク番号> / backlinks:<slug>:<ページ番号> /
 *       projlist:<ページ番号> / static
 */
let cache: Set<string> | null | undefined;

export function renderList(): Set<string> | null {
  if (cache !== undefined) return cache;
  const file = process.env.STL_RENDER_LIST;
  if (!file) {
    cache = null;
    return null;
  }
  try {
    cache = new Set(JSON.parse(fs.readFileSync(file, 'utf-8')) as string[]);
  } catch {
    cache = null;
  }
  return cache;
}

export function shouldRender(key: string): boolean {
  const list = renderList();
  return !list || list.has(key);
}
