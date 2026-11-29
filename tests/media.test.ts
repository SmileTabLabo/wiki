import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SHA = '540be65b964df37da36254c623867c434bb85029f38a252cde61a9baea644da1';
const BIG_SHA = 'a'.repeat(64);
const COMMIT1 = '0123456789abcdef0123456789abcdef01234567';
const COMMIT2 = 'fedcba9876543210fedcba9876543210fedcba98';
let tmp: string;
let media: typeof import('../src/lib/media');

function writeLedger(yaml: string) {
  fs.writeFileSync(path.join(tmp, 'files.yaml'), yaml);
  media.invalidateMediaCache();
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-media-'));
  const manifest = {
    version: 1,
    repos: {},
    byHash: {
      [SHA]: { repo: 'SmileTabLabo/wiki-media-5', path: `54/${SHA}.svg`, commit: COMMIT1, size: 1386 },
      [BIG_SHA]: { repo: 'SmileTabLabo/wiki-media-a', path: `aa/${BIG_SHA}.zip`, commit: COMMIT2, size: 21 * 1024 * 1024 },
    },
  };
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest));
  process.env.STL_MEDIA_MANIFEST = path.join(tmp, 'manifest.json');
  process.env.STL_FILES_LEDGER = path.join(tmp, 'files.yaml');
  media = await import('../src/lib/media');
  writeLedger(
    `files:\n  - sha256: ${BIG_SHA}\n    ext: zip\n    size: 22000000\n    location: raw\n    repo: SmileTabLabo/wiki\n    ref: ${COMMIT1}\n    key: data/big.zip\n`,
  );
});

afterAll(() => {
  delete process.env.STL_MEDIA_MANIFEST;
  delete process.env.STL_FILES_LEDGER;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('resolveMedia', () => {
  it('メディアリポジトリのファイルは jsDelivr の初出コミット URL になる', () => {
    expect(media.resolveMedia(`/m/${SHA}.svg`)).toBe(
      `https://cdn.jsdelivr.net/gh/SmileTabLabo/wiki-media-5@${COMMIT1}/54/${SHA}.svg`,
    );
  });
  it('台帳の raw が jsDelivr より優先される', () => {
    expect(media.resolveMedia(`/m/${BIG_SHA}.zip`)).toBe(
      `https://raw.githubusercontent.com/SmileTabLabo/wiki/${COMMIT1}/data/big.zip`,
    );
  });
  it('未知のハッシュは null', () => {
    expect(media.resolveMedia(`/m/${'b'.repeat(64)}.png`)).toBeNull();
  });
  it('HTML の img が差し替わり、未解決は小さな注記になる', () => {
    const html = media.resolveMediaInHtml(
      `<img src="/m/${SHA}.svg"><img src="/m/${'c'.repeat(64)}.png">`,
    );
    expect(html).toContain('cdn.jsdelivr.net');
    expect(html).toContain('<span class="media-missing">メディアが見つかりません</span>');
    expect(html).toContain('loading="lazy"');
  });
  it('ファイルへのリンク <a href="/m/..."> も解決される（N-9）', () => {
    const html = media.resolveMediaInHtml(`<a href="/m/${BIG_SHA}.zip">ダウンロード</a>`);
    expect(html).toContain(`https://raw.githubusercontent.com/SmileTabLabo/wiki/${COMMIT1}/data/big.zip`);
  });
});

describe('台帳の検証（N-10）', () => {
  it('ブランチ指定の ref は除外され、台帳なしとして扱われる', () => {
    writeLedger(
      `files:\n  - sha256: ${BIG_SHA}\n    ext: zip\n    location: raw\n    repo: SmileTabLabo/wiki\n    ref: master\n    key: data/big.zip\n`,
    );
    // 台帳が無効なので jsDelivr 側も 20MB 超で使えず null
    expect(media.resolveMedia(`/m/${BIG_SHA}.zip`)).toBeNull();
  });
  it('組織外の repo は除外される', () => {
    writeLedger(
      `files:\n  - sha256: ${SHA}\n    ext: svg\n    location: raw\n    repo: EvilOrg/wiki\n    ref: ${COMMIT1}\n    key: x.svg\n`,
    );
    // 除外されるのでメディアリポジトリ台帳（jsDelivr）で解決される
    expect(media.resolveMedia(`/m/${SHA}.svg`)).toContain('cdn.jsdelivr.net');
  });
});
