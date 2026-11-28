/**
 * インライン script/style の検査（W-24）。
 * CSP（script-src 'self' / style-src 'self'）と矛盾する生成物を弾く。
 * 使い方: node scripts/check-inline.mjs [dir=dist]
 */
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.cwd(), process.argv[2] ?? 'dist');
const problems = [];

function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html')) {
      const html = fs.readFileSync(p, 'utf-8');
      if (/<script(?![^>]*\bsrc\s*=)/i.test(html)) problems.push(`${path.relative(dir, p)}: src のない <script>`);
      if (/<style[\s>]/i.test(html)) problems.push(`${path.relative(dir, p)}: <style> 要素`);
      if (/\sstyle\s*=/i.test(html)) problems.push(`${path.relative(dir, p)}: style 属性`);
    }
  }
}

if (!fs.existsSync(dir)) {
  console.error(`[check-inline] ディレクトリがありません: ${dir}`);
  process.exit(1);
}
walk(dir);
if (problems.length) {
  console.error(`[check-inline] 問題が ${problems.length} 件:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('[check-inline] OK');
