/**
 * 関連として扱う frontmatter 項目の一覧（W-07）。
 * relations.ts と索引生成スクリプト（scripts/build-index.mjs）で共有する。
 */
export const RELATION_FIELDS = [
  'maker', 'manufacturer', 'series', 'soc', 'cpu', 'gpu', 'chipmaker',
  'target_device', 'target', 'developer', 'successor', 'predecessor',
  'related_soc', 'verified_targets',
];
