/**
 * node --max-old-space-size=128 scripts/measure-pack.mjs
 * 合成 HTML のみ。Astro 描画や検索索引、ディスク書き込み、実配信の計測ではない。
 */
import { packEntries } from './pack-preview.mjs';
import { checkAdmission } from './release-manifest.mjs';

function* generate(count) {
  for (let i = 0; i < count; i++) {
    const slug = 'page-' + String(i).padStart(7, '0');
    const body = Buffer.from(('<!doctype html><title>' + slug + '</title>').padEnd(3584, ' '));
    yield { key: slug + '/index.html', body };
  }
}

for (const count of [50_000, 500_000]) {
  const start = performance.now();
  let largest = 0;
  const preview = packEntries(generate(count), {
    write(_key, body) { largest = Math.max(largest, body.length); },
  });
  const { release, pages, packs, packedBytes } = preview;
  if (pages !== count || release.files !== count || release.bytes !== 3584 * count) throw new Error('計測件数が一致しません');
  console.log(JSON.stringify({
    pages, rawBytes: release.bytes, packs: packs.length, packedBytes, largest,
    previewBytes: Buffer.byteLength(JSON.stringify(preview) + '\n'),
    originalStaticErrors: ['cloudflare-pages','github-pages'].flatMap(t => checkAdmission(release, t).errors),
    elapsedMs: Math.round(performance.now() - start), maxRSSKiB: process.resourceUsage().maxRSS,
  }));
}
