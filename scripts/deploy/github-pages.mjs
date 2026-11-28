import fs from 'node:fs';
import path from 'node:path';
import { loadContent, parseYamlText } from '../../src/lib/load.js';
import { resolveRedirects } from '../../src/lib/redirects.js';
import { pageUrl } from '../../src/lib/url.js';

/**
 * GitHub Pages 向けの変換（W-23）。
 * _redirects が使えないため、転送は meta refresh の HTML で再現する。
 * CSP は BaseLayout が meta http-equiv で出す（DEPLOY_TARGET=github-pages 時）。
 */
export function prepareGithubPages(dir) {
  const root = process.cwd();
  const contentDir = process.env.CONTENT_DIR ? path.resolve(root, process.env.CONTENT_DIR) : path.join(root, 'content');
  let resolved = new Map();
  try {
    const pages = loadContent(contentDir);
    const raw = parseYamlText(fs.readFileSync(path.join(process.env.DATA_DIR ? path.resolve(root, process.env.DATA_DIR) : path.join(root, 'data'), 'redirects.yaml'), 'utf-8'), 'data/redirects.yaml') ?? {};
    resolved = resolveRedirects(new Set(pages.map((p) => p.slug)), raw).resolved;
  } catch {
    resolved = new Map();
  }
  for (const [from, to] of resolved) {
    const dest = path.join(dir, from, 'index.html');
    if (fs.existsSync(dest)) continue; // 実ページがある場合は上書きしない
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const target = pageUrl(to);
    fs.writeFileSync(
      dest,
      `<!doctype html><html lang="ja"><head><meta charset="utf-8" /><meta http-equiv="refresh" content="0; url=${target}" /><link rel="canonical" href="${target}" /><title>転送</title></head><body><p><a href="${target}">${target}</a> へ転送します。</p></body></html>\n`,
    );
  }
  // _headers / _redirects は GitHub Pages では無効なので取り除く
  for (const f of ['_headers', '_redirects']) {
    fs.rmSync(path.join(dir, f), { force: true });
  }
  fs.writeFileSync(path.join(dir, '.nojekyll'), '');
}
