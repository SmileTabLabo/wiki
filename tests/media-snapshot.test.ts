import { afterEach, beforeEach, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore JS module
import { resolveMediaUrl } from '../src/lib/media-resolve.js';

const script = fileURLToPath(new URL('../scripts/media-manifest.mjs', import.meta.url));
const image = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const sha256 = createHash('sha256').update(image).digest('hex');
const row = { sha256, size: image.length, ext: 'png', commit: '5'.repeat(40), delivery: 'bundle' };
const external = { ...row, sha256: 'a'.repeat(64), ext: 'svg', delivery: 'jsdelivr' };
const url = 'https://raw.githubusercontent.com/SmileTabLabo/wiki-media-' + sha256[0] +
  '/' + row.commit + '/' + sha256.slice(0, 2) + '/' + sha256 + '.png';
let cwd: string;
const file = (name: string) => path.join(cwd, name);
const save = (files: object[]) => fs.writeFileSync(file('data/media-snapshot.json'), JSON.stringify({ version: 1, files }));
const read = () => JSON.parse(fs.readFileSync(file('.cache/media.json'), 'utf8'));
function run(args: string[] = [], env: Record<string, string> = {}) {
  const child = spawnSync(process.execPath, ['--import', './mock.mjs', script, ...args], {
    cwd, encoding: 'utf8',
    env: { CI: 'true', WIKI_BUNDLE_MEDIA: '1', SITE_BASE: '/wiki/', ...env },
  });
  if (child.error) throw child.error;
  return child;
}
const pack = ['--bundle', 'dist'];
const name = 'dist/m/' + sha256 + '.png';

beforeEach(() => {
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-snapshot-'));
  fs.mkdirSync(file('data'));
  fs.mkdirSync(file('dist'));
  save([row, external]);
  fs.writeFileSync(file('mock.mjs'), `
    import fs from 'node:fs';
    import child from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    child.execFileSync = () => { throw Error('git must not run'); };
    syncBuiltinESMExports();
    globalThis.fetch = async (url, options) => {
      fs.appendFileSync('fetch.log', url + '\\n');
      if (options.redirect !== 'error' || options.headers || url !== '${url}') throw Error('bad request');
      const bytes = Buffer.from(process.env.IMAGE || '${image.toString('hex')}', 'hex');
      return new Response(bytes, { headers: { 'content-type': process.env.MIME || 'image/png' } });
    };
  `);
});
afterEach(() => fs.rmSync(cwd, { recursive: true, force: true }));

it('generates from the current snapshot offline, replacing stale cache and matching the exact extension', () => {
  fs.mkdirSync(file('.cache'));
  fs.writeFileSync(file('.cache/media.json'), '{}');
  expect(run().status).toBe(0);
  const manifest = read();
  expect(resolveMediaUrl(sha256, { ext: 'png', manifest })).toBe('/wiki/m/' + sha256 + '.png');
  expect(resolveMediaUrl(sha256, { ext: 'svg', manifest })).toBeNull();
  expect(resolveMediaUrl(external.sha256, { ext: 'svg', manifest })).toContain('@' + row.commit + '/aa/');
  expect(run([], { WIKI_BUNDLE_MEDIA: '0' }).status).toBe(0);
  expect(resolveMediaUrl(sha256, { ext: 'png', manifest: read() })).toContain('https://cdn.jsdelivr.net/gh/');
  expect(fs.existsSync(file('fetch.log'))).toBe(false);
});

it('rejects missing or changed snapshots, even with a warm cache', () => {
  expect(run().status).toBe(0);
  save([external]);
  expect(run(pack).status).toBe(1);
  expect(run().status).toBe(0);
  expect(read().byHash[sha256]).toBeUndefined();
  fs.unlinkSync(file('data/media-snapshot.json'));
  expect(run().status).toBe(1);
  expect(run(pack).status).toBe(1);
  expect(fs.existsSync(file('fetch.log'))).toBe(false);
});

it('rejects duplicate keys, unpinned revisions, extra source URLs, SVG and oversized image approvals', () => {
  for (const files of [[row, row], [{ ...row, commit: 'master' }], [{ ...row, url }],
    [{ ...external, delivery: 'bundle' }], [{ ...row, size: 5 * 1024 * 1024 + 1 }]]) {
    save(files);
    expect(run().status).toBe(1);
  }
  expect(fs.existsSync(file('fetch.log'))).toBe(false);
});

it('only packages approved bytes, validates warm cache and removes revoked images', () => {
  expect(run().status).toBe(0);
  expect(run(pack).status).toBe(0);
  expect(fs.readFileSync(file(name))).toEqual(image);
  expect(run(pack).status).toBe(0);
  expect(fs.readFileSync(file('fetch.log'), 'utf8')).toBe(url + '\n');
  fs.writeFileSync(file(name), Buffer.alloc(image.length));
  expect(run(pack).status).toBe(0);
  expect(fs.readFileSync(file(name))).toEqual(image);
  expect(fs.readFileSync(file('fetch.log'), 'utf8')).toBe(url + '\n');
  const cache = '.cache/verified-media/' + sha256 + '.png';
  fs.mkdirSync(file('verify'));
  expect(run(['--bundle', 'verify']).status).toBe(0);
  expect(fs.readFileSync(file('verify/m/' + sha256 + '.png'))).toEqual(image);
  expect(fs.readFileSync(file('fetch.log'), 'utf8')).toBe(url + '\n');
  fs.writeFileSync(file(cache), Buffer.alloc(image.length));
  fs.unlinkSync(file(name));
  expect(run(pack).status).toBe(0);
  expect(fs.readFileSync(file(cache))).toEqual(image);
  expect(fs.readFileSync(file('fetch.log'), 'utf8')).toBe((url + '\n').repeat(2));
  save([external]);
  expect(run().status).toBe(0);
  expect(run(pack).status).toBe(0);
  expect(fs.readdirSync(file('dist/m'))).toEqual([]);
  expect(fs.readdirSync(file('.cache/verified-media'))).toEqual([]);
});

it('rejects a short or oversized response, wrong MIME, bad SHA-256 and non-image bytes before writing', () => {
  expect(run().status).toBe(0);
  for (const env of [{ IMAGE: '00' }, { IMAGE: image.toString('hex') + '00' },
    { MIME: 'text/html' }, { IMAGE: '00'.repeat(image.length) }]) {
    expect(run(pack, env).status).toBe(1);
    expect(fs.existsSync(file(name))).toBe(false);
  }
  const sha = createHash('sha256').update(Buffer.alloc(image.length)).digest('hex');
  save([{ ...row, sha256: sha }]);
  fs.writeFileSync(file('dist/m/' + sha + '.png'), Buffer.alloc(image.length));
  expect(run().status).toBe(0);
  expect(run(pack).status).toBe(1);
});

it('checks the byte and count budgets before the first download', () => {
  for (const [length, size] of [[26, 5 * 1024 * 1024], [513, 1]]) {
    save(Array.from({ length }, (_, i) => ({ ...row, sha256: i.toString(16).padStart(64, '0'), size })));
    const p = run();
    expect(p.status).toBe(1);
    expect(p.stderr).toContain('128MiB');
    expect(fs.existsSync(file('fetch.log'))).toBe(false);
  }
});
