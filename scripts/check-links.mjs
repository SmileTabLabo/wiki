/**
 * 内部リンクの実在検査（W-05）。
 * dist 内の HTML から href を集め、対応するファイルがあるかを確認する。
 * 使い方: node scripts/check-links.mjs [dir=dist]
 * SITE_BASE は site.config.mjs の設定値を使う（接頭辞として剥がしてから引く）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { siteConfig } from '../site.config.mjs';

const dir = path.resolve(process.cwd(), process.argv[2] ?? 'dist');
const base = siteConfig.SITE_BASE;
const broken = [];
let checked = 0;

function existsFor(urlPath) {
  let p = urlPath;
  if (base !== '/' && p.startsWith(base)) p = `/${p.slice(base.length)}`;
  if (!p.startsWith('/')) return true; // 相対リンクは対象外
  const rel = p.replace(/^\//, '');
  const candidates = p.endsWith('/')
    ? [path.join(dir, rel, 'index.html')]
    : [path.join(dir, rel), path.join(dir, rel, 'index.html')];
  return candidates.some((c) => fs.existsSync(c));
}

function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html')) {
      const html = fs.readFileSync(p, 'utf-8');
      for (const m of html.matchAll(/href="([^"]+)"/g)) {
        const href = m[1];
        if (!href.startsWith('/') || href.startsWith('//')) continue;
        // /admin/ は編集バックエンド（別アプリ）が担うため対象外
        if (href.startsWith('/admin/')) continue;
        const clean = href.split('#')[0].split('?')[0];
        if (!clean) continue;
        checked++;
        if (!existsFor(clean)) {
          broken.push(`${path.relative(dir, p)}: ${href}`);
        }
      }
    }
  }
}

if (!fs.existsSync(dir)) {
  console.error(`[check-links] ディレクトリがありません: ${dir}`);
  process.exit(1);
}
walk(dir);
if (broken.length) {
  console.error(`[check-links] 壊れたリンクが ${broken.length} 件:\n${broken.slice(0, 50).join('\n')}`);
  process.exit(1);
}
console.log(`[check-links] OK（${checked} 件）`);
