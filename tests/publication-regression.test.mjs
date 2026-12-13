import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { bundleSearch, stampSearchOrigin } from '../scripts/deploy/index.mjs';
import { checkStaticBudget } from '../scripts/deploy/cloudflare-pages.mjs';

test('packaging requires the exact search revision and keeps the index with the site', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-release-'));
  const site = path.join(dir, 'dist'), idx = path.join(dir, 'idx');
  fs.mkdirSync(site); fs.mkdirSync(idx);
  const m = path.join(idx, 'manifest.json');
  const release = 'a'.repeat(40);
  fs.writeFileSync(m, JSON.stringify({ sourceCommit: 'wrong', hash: 'abc' }));
  assert.throws(() => bundleSearch(site, idx, release), /一致/);
  assert.equal(fs.existsSync(path.join(site, '_wiki-index')), false);
  fs.writeFileSync(m, JSON.stringify({ sourceCommit: release, hash: 'abc' }));
  fs.writeFileSync(path.join(idx, '_headers'), 'mirror-only');
  bundleSearch(site, idx, release);
  assert.equal(JSON.parse(fs.readFileSync(path.join(site, '_wiki-index', release, 'manifest.json'))).sourceCommit, release);
  assert.equal(fs.existsSync(path.join(site, '_wiki-index', release, '_headers')), false);
});

test('a failed legacy index deploy does not publish the site', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-release-'));
  const bin = path.join(dir, 'node_modules/.bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.mkdirSync(path.join(dir, 'search'));
  fs.writeFileSync(path.join(bin, 'wrangler'), '#!/bin/sh\necho "$5" >> deploy.log\nif [ "$5" = "legacy" ]; then exit 23; fi\n', { mode: 0o700 });
  const moduleUrl = new URL('../scripts/deploy/cloudflare-pages.mjs', import.meta.url);
  const p = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {deployCloudflarePages} from ${JSON.stringify(moduleUrl.href)}; deployCloudflarePages({dir:'dist',searchDir:'search',siteProject:'public',searchProject:'legacy'})`], { cwd: dir });
  assert.notEqual(p.status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'deploy.log'), 'utf8'), 'legacy\n');
});

test('cold CI without a pinned snapshot must not emit an empty successful manifest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-media-'));
  const file = new URL('../scripts/media-manifest.mjs', import.meta.url);
  const p = spawnSync(process.execPath, [file.pathname], { cwd: dir, env: { ...process.env, CI:'true', STL_CACHE_DIR:'.cache', STL_MEDIA_MANIFEST:'' } });
  assert.equal(p.status, 1);
  assert.match(p.stderr.toString(), /台帳の生成に失敗/);
  assert.equal(fs.existsSync(path.join(dir, '.cache/media.json')), false);
});

test('rejects asset size and aggregate file count before upload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-budget-'));
  fs.mkdirSync(path.join(dir, '_wiki-index'));
  fs.writeFileSync(path.join(dir, 'page.html'), 'page');
  fs.writeFileSync(path.join(dir, '_wiki-index/manifest.json'), 'index');
  assert.equal(checkStaticBudget(dir, { maxFiles: 2, maxBytes: 5 }), 2);
  assert.throws(() => checkStaticBudget(dir, { maxFiles: 1, maxBytes: 5 }), /ファイル数/);
  assert.throws(() => checkStaticBudget(dir, { maxFiles: 2, maxBytes: 4 }), /1ファイル/);
});

test('pins released HTML to one generation without rebuilding article bodies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-index-pin-'));
  const rev = 'a'.repeat(40);
  const origin = 'https://example.com/wiki/_wiki-index';
  const article = `<meta name="stl-search-origin" content="${origin}"><article>本文</article>`;
  fs.writeFileSync(path.join(dir, 'index.html'), article);
  fs.writeFileSync(path.join(dir, 'redirect.html'), '<meta http-equiv="refresh">');
  assert.equal(stampSearchOrigin(dir, origin, rev), 1);
  assert.equal(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), article.replace(origin, origin + '/' + rev));
  assert.equal(fs.readFileSync(path.join(dir, 'redirect.html'), 'utf8'), '<meta http-equiv="refresh">');
});
