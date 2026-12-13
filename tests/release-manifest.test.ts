import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertAdmission, checkAdmission, createReleaseManifest, verifyRelease,
} from '../scripts/release-manifest.mjs';
import { buildPreview, readPackedPage } from '../scripts/pack-preview.mjs';

const sha = 'a'.repeat(40);
const roots: string[] = [];

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-release-test-'));
  roots.push(root);
  const dir = path.join(root, 'dist');
  function put(key: string, body: string) {
    const file = path.join(dir, key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  put('index.html', 'home');
  return { root, dir, put, out: path.join(root, 'preview') };
}

afterEach(() => {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('release v1', () => {
  it('is portable and notices additions, removals, metadata edits and same-length content edits', () => {
    const a = fixture(), b = fixture();
    a.put('z/index.html', 'last');
    a.put('b/index.html', 'first');
    b.put('b/index.html', 'first');
    b.put('z/index.html', 'last');
    const m = createReleaseManifest(a.dir, { base: '/wiki/', sourceCommit: sha });
    expect(m).toMatchObject({ version: 1, files: 3, bytes: 13, maxFileBytes: 5 });
    expect(verifyRelease(b.dir, JSON.parse(JSON.stringify(m)))).toEqual(m);
    expect(() => verifyRelease(a.dir, { ...m, files: 1 })).toThrow();
    expect(() => verifyRelease(a.dir, m, { base: '/' })).toThrow();
    b.put('z/index.html', 'LAST');
    expect(() => verifyRelease(b.dir, m)).toThrow();
    b.put('z/index.html', 'last');
    b.put('other', 'x');
    expect(() => verifyRelease(b.dir, m)).toThrow();
    expect(() => verifyRelease(a.dir, createReleaseManifest(b.dir))).toThrow();
  });

  it('requires one matching index for bundled builds, without mixing legacy and pinned paths', () => {
    const { dir, put } = fixture();
    const build = () => createReleaseManifest(dir, { requireIndex: true, sourceCommit: sha });
    const row = JSON.stringify({ hash: 'abc', sourceCommit: sha });
    expect(build).toThrow();
    const key = '_wiki-index/' + sha + '/manifest.json';
    put(key, JSON.stringify({ hash: 'abc', sourceCommit: 'b'.repeat(40) }));
    expect(build).toThrow();
    put(key, row);
    expect(build().index.path).toBe(key);
    put('_wiki-index/manifest.json', row);
    expect(build).toThrow();
    const other = fixture();
    other.put('_wiki-index/manifest.json', row);
    expect(createReleaseManifest(other.dir).index.hash).toBe('abc');
    const mixed = fixture();
    mixed.put(key, row);
    mixed.put('_wiki-index/' + 'b'.repeat(40) + '/d/01.json', '{}');
    expect(() => createReleaseManifest(mixed.dir)).toThrow();
  });

  it('rejects symbolic links instead of reading through them', () => {
    const { dir } = fixture();
    fs.symlinkSync(path.join(dir, 'index.html'), path.join(dir, 'ref'));
    expect(() => createReleaseManifest(dir)).toThrow(/通常ファイル/);
  });

  it('allows limits exactly, warns at 80% and rejects excess by provider', () => {
    const m = createReleaseManifest(fixture().dir);
    const cloud = 'cloudflare-pages', git = 'github-pages';
    const full = { ...m, files: 20_000, maxFileBytes: 25 * 1024 * 1024, bytes: 1_000_000_000 };
    expect(assertAdmission(full, cloud).warnings).toHaveLength(2);
    expect(assertAdmission(full, git).ok).toBe(true);
    expect(checkAdmission({ ...m, files: 16_000 }, cloud).warnings).toHaveLength(1);
    expect(() => assertAdmission({ ...full, files: 20_001 }, cloud)).toThrow(/files/);
    expect(() => assertAdmission({ ...full, maxFileBytes: full.maxFileBytes + 1 }, cloud)).toThrow(/maxFileBytes/);
    expect(() => assertAdmission({ ...full, bytes: full.bytes + 1 }, git)).toThrow(/bytes/);
    expect(() => assertAdmission(m, 'unknown')).toThrow();
    expect(() => assertAdmission({ ...m, version: 2 }, cloud)).toThrow();
  });

  it('checks actual Cloudflare redirects and headers, not comment lines', () => {
    const { dir, put } = fixture();
    put('_headers', '# test\n' + '/*\n  Name: value\n'.repeat(101) + '  Long: ' + 'x'.repeat(2000));
    put('_redirects', '# test\n' + '/a /b 301\n'.repeat(2001) + '/:name /b 301\n'.repeat(100) + '/x/* /b 302\n/' + 'a'.repeat(1000) + ' /b 301');
    const m = createReleaseManifest(dir);
    expect(m).toMatchObject({ staticRedirects: 2002, dynamicRedirects: 101, headerRules: 101 });
    expect(checkAdmission(m, 'cloudflare-pages').errors).toHaveLength(5);
  });
});

describe('local packed preview', () => {
  it('round-trips article, listing, backlinks and Japanese bytes at the original URLs across packs', () => {
    const { root, dir, put, out } = fixture();
    put('maker/backlinks/2/index.html', '参照元');
    put('maker/all/index.html', '一覧');
    put('maker/index.html', 'メーカー');
    put('hot/index.html', 'pinned');
    put('recent/index.html', 'recent');
    put('search/index.html', 'search');
    for (let i = 0; i < 2049; i++) put('node-' + i + '/index.html', 'entry-' + i);
    const opts = { base: '/wiki/', keep: new Set(['hot']) };
    const p = buildPreview(dir, out, opts);
    expect(p.release).toEqual(createReleaseManifest(dir, opts));
    expect(p).toMatchObject({ pages: 2052, staticFiles: 4 });
    expect(p.packs.length).toBeGreaterThan(2);
    expect(buildPreview(dir, path.join(root, 'second'), opts)).toEqual(p);
    const read = (url: string) => readPackedPage(out, p, url)?.toString();
    expect(read('/wiki/maker/')).toBe('メーカー');
    expect(read('/wiki/maker/all/')).toBe('一覧');
    expect(read('/wiki/maker/backlinks/2/')).toBe('参照元');
    for (const n of [0, 12, 300, 812, 1024, 2048]) expect(read('/wiki/node-' + n + '/')).toBe('entry-' + n);
    expect(read('/maker/')).toBeUndefined();
    expect(read('/wiki/no-such-page/')).toBeUndefined();
    expect(read('/wiki/hot/')).toBeUndefined();
    expect(fs.readFileSync(path.join(out, 'static/hot/index.html'), 'utf8')).toBe('pinned');
    expect(() => buildPreview(dir, out)).toThrow();
    expect(() => buildPreview(dir, path.join(dir, 'inside'))).toThrow();
  });

  it('rejects truncated and corrupted packed data as well as altered indexes', () => {
    const { dir, put, out } = fixture();
    put('article/index.html', 'abc');
    const p = buildPreview(dir, out);
    const read = () => readPackedPage(out, p, '/article/');
    const binary = path.join(out, 'packs', p.packs[0].hash + '.bin');
    fs.writeFileSync(binary, 'abc'.slice(0, 2));
    expect(read).toThrow(/途中/);
    fs.writeFileSync(binary, 'xyz');
    expect(read).toThrow(/記事/);
    fs.writeFileSync(path.join(out, 'packs', p.packs[0].indexHash + '.json'), '[]');
    expect(read).toThrow(/索引/);
  });
});
