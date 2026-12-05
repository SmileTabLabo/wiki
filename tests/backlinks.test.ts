import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 参照元の全件一覧（Q3-6）。
 * 生成は「直接の参照元が1件以上あるページ」すべて。
 * 全件一覧は上限（200件）ごとにページ分けされる。
 */

let root: string;
let dist: string;

const LINKERS = 201;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-backlinks-'));
  const content = path.join(root, 'content');
  fs.mkdirSync(path.join(content, 'device'), { recursive: true });
  fs.mkdirSync(path.join(content, 'project'), { recursive: true });
  fs.writeFileSync(path.join(content, 'device/hub.md'), '---\nname: ハブ機\n---\n中心の機器。\n');
  fs.writeFileSync(path.join(content, 'device/low.md'), '---\nname: 小規模機\n---\n参照元が1件だけ。\n');
  for (let i = 0; i < LINKERS; i++) {
    fs.writeFileSync(
      path.join(content, `project/linker-${i}.md`),
      `---\nname: 参照プロジェクト${i}\ntarget_device: hub\n---\nハブ機を使う。\n`,
    );
  }
  fs.writeFileSync(
    path.join(content, 'project/one.md'),
    '---\nname: 唯一の参照\ntarget_device: low\n---\n小規模機を使う。\n',
  );
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'redirects.yaml'), '# 転送なし\n');
  const manifest = path.join(root, 'media-manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({ version: 1, repos: {}, byHash: {} }));
  dist = path.join(root, 'dist');
  execFileSync('node', ['scripts/build.mjs', '--skip-media', '--full'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      CONTENT_DIR: content,
      DATA_DIR: dataDir,
      STL_MEDIA_MANIFEST: manifest,
      STL_DIST_DIR: dist,
      STL_CACHE_DIR: path.join(root, 'cache'),
      STL_SEARCH_OUT: path.join(root, 'search'),
    },
    encoding: 'utf-8',
    timeout: 600000,
  });
}, 600000);

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const read = (rel: string) => fs.readFileSync(path.join(dist, rel), 'utf-8');
const countItems = (html: string) => (html.match(/\/linker-\d+\//g) ?? []).length;
/** リンク元一覧の行数（各行の「← リンク」の数） */
const countRows = (html: string) => (html.match(/>← リンク<\/a>/g) ?? []).length;

describe('参照元の全件一覧（Q3-6）', () => {
  it('上限を超えたページは上限ごとにページ分けされる', () => {
    const p1 = read('hub/backlinks/index.html');
    expect(p1).toContain('200件の項目を表示中');
    expect(countRows(p1)).toBe(200);
    expect(p1).toContain('#/edit/project/linker-0');
    expect(p1).toContain('(前の 200 件 |');
    expect(p1).toContain('次の 200 件');
    expect(p1).not.toContain('1 / 2');
    const p2 = read('hub/backlinks/2/index.html');
    expect(countRows(p2)).toBe(1);
    expect(p2).toContain('1件の項目を表示中');
    expect(p2).toContain('前の 200 件');
    expect(p2).not.toContain('2 / 2');
  });

  it('参照元が1件のページにも全件一覧が生成される（上限以下でも作る）', () => {
    const p = read('low/backlinks/index.html');
    expect(p).toContain('1件の項目を表示中');
    expect(countRows(p)).toBe(1);
    expect(p).toContain('唯一の参照');
    // 1ページだけなのでページ送りは出ない
    expect(p).not.toContain('前の 200 件');
  });

  it('本体ページは上限超えのときだけ全件一覧へ誘導する', () => {
    expect(read('hub/index.html')).toContain('参照元の一覧（全201件）');
    expect(read('low/index.html')).not.toContain('参照元の一覧');
  });

  it('配布物一覧も上限ごとにページ分けされる（全件ページの上限）', () => {
    // このフィクスチャでは project コレクションが202件ある
    const p1 = read('project/index.html');
    expect(countItems(p1)).toBe(200);
    expect(p1).toContain('1 / 2');
    const p2 = read('project/p/2/index.html');
    // 2ページ目はリンカー最後の1件＋「唯一の参照」の2件
    expect(countItems(p2)).toBe(1);
    expect(p2).toContain('唯一の参照');
    expect(p2).toContain('2 / 2');
  });
});
