/**
 * 種別（コレクション）の日本語ラベルの正本（UI再設計 P0）。
 * 編集側は複製を持ち、一致テストでずれを検出する。
 */
export const COLLECTION_LABELS = {
  device: '機器',
  series: 'シリーズ',
  category: 'カテゴリ',
  component: '部品',
  maker: 'メーカー',
  software: 'ソフトウェア',
  technique: '手法',
  analysis: '解析記録',
  project: '配布物',
  glossary: '用語',
  page: 'ページ',
};

/** 種別の日本語ラベル。未知の種別はそのまま返す */
export function collectionLabel(collection) {
  return COLLECTION_LABELS[collection] ?? collection;
}
