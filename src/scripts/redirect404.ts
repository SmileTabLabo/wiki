// 404 時の転送フォールバック（W-13）。
// _redirects の上限を超えた転送は検索プロジェクトのシャードを引き、
// 一致すれば転送先へ location.replace する。
// 転送先が見つからなければ、「内容がないページ」の画面として描き直す:
// 見出しを slug に差し替え、検索・作成リンクと作成タブに slug を差し込む。
import { shardKey } from '../lib/normalize.js';
import { isValidSlug, isReservedSlug } from '../lib/slug.js';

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

/** 転送先がなかったときの描き直し（MediaWiki の noarticletext 相当の画面にする） */
function applyMissingPage(): void {
  if (!slug) return;
  const heading = document.getElementById('firstHeading');
  if (heading) heading.textContent = slug;

  const enc = encodeURIComponent(slug);
  // 404.astro 側で href の末尾に slug を差し込める形（?q= / ?slug=）で置いてある
  const searchLink = document.getElementById('stl-notfound-search');
  if (searchLink) {
    const href = searchLink.getAttribute('href');
    if (href) searchLink.setAttribute('href', href + enc);
  }

  const createLink = document.getElementById('stl-notfound-create');
  const createTab = document.getElementById('stl-create-tab');
  if (isValidSlug(slug) && !isReservedSlug(slug)) {
    let createHref = '';
    if (createLink) {
      const href = createLink.getAttribute('href');
      if (href) {
        createHref = href + enc;
        createLink.setAttribute('href', createHref);
      }
    }
    if (createTab && createHref) createTab.setAttribute('href', createHref);
  } else {
    // slug の形式に合わない URL では作成を出さず、検索の案内だけにする
    const wrap = document.getElementById('stl-notfound-create-wrap');
    if (wrap) wrap.style.display = 'none';
    if (createTab) createTab.style.display = 'none';
  }
}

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
      else applyMissingPage();
    })
    .catch(() => {
      // 引けなければ転送先なしとして描き直す
      applyMissingPage();
    });
} else {
  applyMissingPage();
}
