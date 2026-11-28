// 404 時の転送フォールバック（W-13）。
// _redirects の上限を超えた転送は検索プロジェクトのシャードを引き、
// 一致すれば転送先へ location.replace する。
import { shardKey } from '../lib/normalize.js';

const origin = document.querySelector('meta[name="stl-search-origin"]')?.getAttribute('content') ?? '';
const siteBase = document.querySelector('meta[name="stl-site-base"]')?.getAttribute('content') ?? '/';

function currentSlug(): string {
  const path = location.pathname.startsWith(siteBase)
    ? location.pathname.slice(siteBase.length)
    : location.pathname.replace(/^\//, '');
  const seg = path.split('/')[0] ?? '';
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

const slug = currentSlug();
if (origin && slug) {
  const key = shardKey(slug);
  const getJson = (name: string) =>
    fetch(`${origin}/redirects/${encodeURIComponent(name)}`).then((r) => (r.ok ? r.json() : null));
  getJson(`${key}.json`)
    .then(async (map) => {
      // 大きいシャードは {"split": N} + 分割ファイルの形（W-17）
      if (map && typeof map === 'object' && typeof (map as { split?: unknown }).split === 'number') {
        const parts = await Promise.all(
          Array.from({ length: (map as { split: number }).split }, (_, i) => getJson(`${key}.${i}.json`)),
        );
        map = Object.assign({}, ...parts.filter((p) => p && typeof p === 'object'));
      }
      const to = map && typeof map === 'object' ? (map as Record<string, string>)[slug] : undefined;
      if (to) location.replace(`${siteBase}${to}/${location.search}${location.hash}`);
    })
    .catch(() => {
      /* 引けなければ 404 のまま */
    });
}
