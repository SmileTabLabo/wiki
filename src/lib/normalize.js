/**
 * 検索用の文字列正規化（W-12/W-17/W-18 で共有）。
 * NFKC 化し、小文字化し、空白・ハイフン・中黒・アンダースコアを取り除く。
 */
export function normalizeText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-・_]+/g, '');
}

/** シャードキー: 正規化した文字列の先頭2文字（1文字ならその1文字） */
export function shardKey(normalized) {
  return normalized.slice(0, 2);
}
