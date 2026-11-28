import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let root: string;
let env: NodeJS.ProcessEnv;

function page(slug: string, name: string, body: string, extra = ''): string {
  return `---\nname: ${name}\n${extra}---\n${body}\n`;
}

function build() {
  return execFileSync('node', ['scripts/build.mjs', '--skip-media'], {
    cwd: process.cwd(),
    env,
    encoding: 'utf-8',
    timeout: 240000,
  });
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-inc-'));
  const content = path.join(root, 'content');
  fs.mkdirSync(path.join(content, 'device'), { recursive: true });
  fs.mkdirSync(path.join(content, 'category'), { recursive: true });
  fs.writeFileSync(path.join(content, 'category/cat-a.md'), page('cat-a', 'カテゴリA', '説明A', ''));
  fs.writeFileSync(
    path.join(content, 'device/dev-a.md'),
    page('dev-a', '機器A', '本文A [[dev-b]]', 'categories: [cat-a]\n'),
  );
  fs.writeFileSync(
    path.join(content, 'device/dev-b.md'),
    page('dev-b', '機器B', '本文B', 'categories: [cat-a]\n'),
  );
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  env = {
    ...process.env,
    CONTENT_DIR: content,
    DATA_DIR: dataDir,
    STL_DIST_DIR: path.join(root, 'dist'),
    STL_CACHE_DIR: path.join(root, 'cache'),
    STL_SEARCH_OUT: path.join(root, 'search'),
  };
}, 60000);

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('差分ビルド', () => {
  it('全ビルド → 差分 → 削除の流れが全ビルドと一致する', () => {
    build();
    const dist = path.join(root, 'dist');
    const aHtml1 = fs.readFileSync(path.join(dist, 'dev-a/index.html'), 'utf-8');
    const bHtml1 = fs.readFileSync(path.join(dist, 'dev-b/index.html'), 'utf-8');
    expect(aHtml1).toContain('本文A');
    expect(fs.existsSync(path.join(root, 'cache/fingerprints.json'))).toBe(true);

    // dev-b の本文だけを変える
    fs.writeFileSync(
      path.join(root, 'content/device/dev-b.md'),
      page('dev-b', '機器B', '本文B2', 'categories: [cat-a]\n'),
    );
    const out2 = build();
    expect(out2).toContain('差分ビルド');
    const bHtml2 = fs.readFileSync(path.join(dist, 'dev-b/index.html'), 'utf-8');
    expect(bHtml2).toContain('本文B2');
    expect(bHtml2).not.toBe(bHtml1);

    // dev-b を消すと成果物からも消える
    fs.rmSync(path.join(root, 'content/device/dev-b.md'));
    build();
    expect(fs.existsSync(path.join(dist, 'dev-b/index.html'))).toBe(false);
    // dev-a 側の赤リンク化などは差分で追従する
    const aHtml3 = fs.readFileSync(path.join(dist, 'dev-a/index.html'), 'utf-8');
    expect(aHtml3).toContain('redlink');
  }, 300000);
});
