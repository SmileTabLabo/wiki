/**
 * e2e 用の簡易静的サーバー。dist と out/search を別ポートで配信する。
 * 使い方: node tests/e2e/serve.mjs <dir> <port>
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2]);
const port = Number(process.argv[3]);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let p = path.join(dir, decodeURIComponent(url.pathname));
    if (url.pathname.endsWith('/')) p = path.join(p, 'index.html');
    if (!fs.existsSync(p) && fs.existsSync(`${p}.html`)) p = `${p}.html`;
    if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) {
      const notFound = path.join(dir, '404.html');
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' });
      res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : 'not found');
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream',
      'access-control-allow-origin': '*',
    });
    res.end(fs.readFileSync(p));
  })
  .listen(port, () => console.log(`serving ${dir} on ${port}`));
