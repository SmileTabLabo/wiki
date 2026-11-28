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
  fetch(`${origin}/redirects/${encodeURIComponent(shardKey(slug))}.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((map) => {
      const to = map && typeof map === 'object' ? (map as Record<string, string>)[slug] : undefined;
      if (to) location.replace(`${siteBase}${to}/${location.search}${location.hash}`);
    })
    .catch(() => {
      /* 引けなければ 404 のまま */
    });
}
