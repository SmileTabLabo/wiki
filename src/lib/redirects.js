import { isValidSlug } from './slug.js';

/**
 * 転送表の検証と連鎖解決（W-13）。
 * pages: ページ slug の配列または Set。redirects: { from: to }。
 * 戻り値: { resolved: Map<from, 最終転送先>, errors: string[] }
 * 連鎖は最大5段まで。ループ・ページとの衝突・存在しない転送先はエラー。
 */
export function resolveRedirects(pages, redirects) {
  const pageSlugs = pages instanceof Set ? pages : new Set(pages);
  const errors = [];
  const raw = new Map();

  for (const [from, to] of Object.entries(redirects ?? {})) {
    if (!isValidSlug(from)) {
      errors.push(`転送元が slug 形式ではありません: ${from}`);
      continue;
    }
    if (pageSlugs.has(from)) {
      errors.push(`転送元がページと衝突しています: ${from}`);
      continue;
    }
    if (!isValidSlug(to)) {
      errors.push(`転送先が slug 形式ではありません: ${from} -> ${to}`);
      continue;
    }
    raw.set(from, to);
  }

  const resolved = new Map();
  for (const from of raw.keys()) {
    const seen = new Set([from]);
    let cur = raw.get(from);
    let hops = 1;
    let ok = true;
    while (raw.has(cur)) {
      if (seen.has(cur)) {
        errors.push(`転送がループしています: ${from} -> ${cur}`);
        ok = false;
        break;
      }
      seen.add(cur);
      cur = raw.get(cur);
      hops++;
      if (hops > 5) {
        errors.push(`転送の連鎖が長すぎます（5段まで）: ${from}`);
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (!pageSlugs.has(cur)) {
      errors.push(`転送先のページが存在しません: ${from} -> ${cur}`);
      continue;
    }
    resolved.set(from, cur);
  }
  return { resolved, errors };
}
