/**
 * 分かち書き索引の検証: dist/pagefind をローカル HTTP で配信し、
 * Pagefind の検索 API（dist/pagefind/pagefind.js）で実クエリを検索して上位ヒットを出す。
 * 使い方: npm run build の後に `node scripts/verify-search.mjs`
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const QUERIES = ['タブレット', 'シリアルコンソール', '分解', 'カスタムROM', 'ブートローダー'];

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]));
  fs.readFile(p, (e, d) => {
    if (e) { res.writeHead(404); res.end(); }
    else { res.writeHead(200, { 'content-type': MIME[path.extname(p)] ?? 'application/octet-stream' }); res.end(d); }
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

try {
  const pf = await import(path.join(DIST, 'pagefind', 'pagefind.js'));
  await pf.options({ basePath: `http://127.0.0.1:${port}/pagefind/` });
  await pf.init();
  for (const q of QUERIES) {
    const s = await pf.search(q);
    console.log(`\nクエリ: ${q}  ヒット ${s.results.length} 件`);
    for (const r of s.results.slice(0, 5)) {
      const d = await r.data();
      console.log(`  ${String(d.url).replace(/^https?:\/\/[^/]+/, '')}  ${d.meta?.title ?? ''}`);
    }
    if (s.results.length === 0) console.log('  (ヒットなし)');
  }
} finally {
  server.close();
}
