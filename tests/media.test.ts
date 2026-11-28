import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SHA = '540be65b964df37da36254c623867c434bb85029f38a252cde61a9baea644da1';
const BIG_SHA = 'a'.repeat(64);
let tmp: string;
let media: typeof import('../src/lib/media');

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-media-'));
  const manifest = {
    version: 1,
    repos: {},
    byHash: {
      [SHA]: { repo: 'SmileTabLabo/wiki-media-5', path: `54/${SHA}.svg`, commit: 'abc123', size: 1386 },
      [BIG_SHA]: { repo: 'SmileTabLabo/wiki-media-a', path: `aa/${BIG_SHA}.zip`, commit: 'def456', size: 21 * 1024 * 1024 },
    },
  };
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(
    path.join(tmp, 'files.yaml'),
    `files:\n  - sha256: ${BIG_SHA}\n    ext: zip\n    size: 22000000\n    location: raw\n    repo: SmileTabLabo/wiki\n    ref: master\n    key: data/big.zip\n`,
  );
  process.env.STL_MEDIA_MANIFEST = path.join(tmp, 'manifest.json');
  process.env.STL_FILES_LEDGER = path.join(tmp, 'files.yaml');
  media = await import('../src/lib/media');
  media.invalidateMediaCache();
});

afterAll(() => {
  delete process.env.STL_MEDIA_MANIFEST;
  delete process.env.STL_FILES_LEDGER;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('resolveMedia', () => {
  it('メディアリポジトリのファイルは jsDelivr の初出コミット URL になる', () => {
    expect(media.resolveMedia(`/m/${SHA}.svg`)).toBe(
      `https://cdn.jsdelivr.net/gh/SmileTabLabo/wiki-media-5@abc123/54/${SHA}.svg`,
    );
  });
  it('台帳の raw が jsDelivr より優先される', () => {
    expect(media.resolveMedia(`/m/${BIG_SHA}.zip`)).toBe(
      'https://raw.githubusercontent.com/SmileTabLabo/wiki/master/data/big.zip',
    );
  });
  it('未知のハッシュは null', () => {
    expect(media.resolveMedia(`/m/${'b'.repeat(64)}.png`)).toBeNull();
  });
  it('HTML の img が差し替わり、未解決はプレースホルダになる', () => {
    const html = media.resolveMediaInHtml(
      `<img src="/m/${SHA}.svg"><img src="/m/${'c'.repeat(64)}.png">`,
    );
    expect(html).toContain('cdn.jsdelivr.net');
    expect(html).toContain('/assets/media-missing.svg');
  });
});
