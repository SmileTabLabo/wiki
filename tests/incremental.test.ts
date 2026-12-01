import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 差分ビルドの検証（W-20 / N-4）。
 * 計画の6シナリオそれぞれについて、差分ビルドの成果物（dist と検索索引）が
 * 全ビルドとバイト一致することを確かめる（検索 manifest の generatedAt のみ除く）。
 */

let root: string;
let envMain: NodeJS.ProcessEnv;
let envFull: NodeJS.ProcessEnv;

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

function treeHashes(dir: string, isSearch = false): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const rel = path.relative(dir, p);
        let buf = fs.readFileSync(p);
        if (isSearch && rel === 'manifest.json') {
          const j = JSON.parse(buf.toString('utf-8'));
          delete j.generatedAt;
          const sortKeys = (v: any): any =>
            Array.isArray(v)
              ? v.map(sortKeys)
              : v && typeof v === 'object'
                ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
                : v;
          buf = Buffer.from(JSON.stringify(sortKeys(j)));
        }
        map.set(rel, sha256(buf));
      }
    }
  };
  walk(dir);
  return map;
}

function expectSameTrees(aDir: string, bDir: string, isSearch = false) {
  const a = treeHashes(aDir, isSearch);
  const b = treeHashes(bDir, isSearch);
  const diff: string[] = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    if (a.get(k) !== b.get(k)) diff.push(k);
  }
  expect(diff, `差分のあるファイル: ${diff.slice(0, 10).join(', ')}`).toEqual([]);
}

function runBuild(env: NodeJS.ProcessEnv, args: string[] = []) {
  return execFileSync('node', ['scripts/build.mjs', '--skip-media', ...args], {
    cwd: process.cwd(),
    env,
    encoding: 'utf-8',
    timeout: 600000,
  });
}

function page(name: string, body: string, extra = ''): string {
  return `---\nname: ${name}\n${extra}---\n${body}\n`;
}

const distMain = () => path.join(root, 'dist');
const distFull = () => path.join(root, 'full-dist');
const readMain = (rel: string) => fs.readFileSync(path.join(distMain(), rel), 'utf-8');

function expectConsistent() {
  runBuild(envFull, ['--full']);
  expectSameTrees(distMain(), distFull());
  expectSameTrees(path.join(root, 'search'), path.join(root, 'full-search'), true);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-inc-'));
  const content = path.join(root, 'content');
  fs.mkdirSync(path.join(content, 'device'), { recursive: true });
  fs.mkdirSync(path.join(content, 'category'), { recursive: true });
  fs.writeFileSync(path.join(content, 'category/cat-a.md'), page('カテゴリA', '説明A'));
  fs.writeFileSync(path.join(content, 'category/cat-b.md'), page('カテゴリB', '説明B'));
  fs.writeFileSync(
    path.join(content, 'device/dev-a.md'),
    page('機器A', '本文A [[dev-b]] [[legacy-dev]]', 'categories: [cat-a]\n'),
  );
  fs.writeFileSync(
    path.join(content, 'device/dev-b.md'),
    page('機器B', '本文B', 'categories: [cat-a]\n'),
  );
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'redirects.yaml'), '# 転送なし\n');
  const manifest = path.join(root, 'media-manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({ version: 1, repos: {}, byHash: {} }));
  const base = {
    ...process.env,
    CONTENT_DIR: content,
    DATA_DIR: dataDir,
    STL_MEDIA_MANIFEST: manifest,
  };
  envMain = {
    ...base,
    STL_DIST_DIR: distMain(),
    STL_CACHE_DIR: path.join(root, 'cache'),
    STL_SEARCH_OUT: path.join(root, 'search'),
  };
  envFull = {
    ...base,
    STL_DIST_DIR: distFull(),
    STL_CACHE_DIR: path.join(root, 'full-cache'),
    STL_SEARCH_OUT: path.join(root, 'full-search'),
  };
}, 60000);

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('差分ビルド（6シナリオ、全ビルドとバイト一致）', () => {
  it('初期ビルド', () => {
    runBuild(envMain);
    expect(fs.existsSync(path.join(root, 'cache/fingerprints.json'))).toBe(true);
    expect(readMain('dev-a/index.html')).toContain('本文A');
    expectConsistent();
  }, 600000);

  it('シナリオ1: 名称変更（リンク文字列と逆引きの名称に伝播する）', () => {
    fs.writeFileSync(
      path.join(root, 'content/device/dev-b.md'),
      page('機器B改', '本文B', 'categories: [cat-a]\n'),
    );
    const out = runBuild(envMain);
    expect(out).toContain('差分ビルド');
    expect(readMain('dev-a/index.html')).toContain('機器B改');
    expectConsistent();
  }, 600000);

  it('シナリオ2: カテゴリ付け替え', () => {
    fs.writeFileSync(
      path.join(root, 'content/device/dev-a.md'),
      page('機器A', '本文A [[dev-b]] [[legacy-dev]]', 'categories: [cat-b]\n'),
    );
    runBuild(envMain);
    expect(readMain('cat-b/index.html')).toContain('機器A');
    expectConsistent();
  }, 600000);

  it('シナリオ3: 関連追加（逆引きに出る）', () => {
    fs.writeFileSync(
      path.join(root, 'content/device/dev-a.md'),
      page('機器A', '本文A [[dev-b]] [[legacy-dev]]', 'categories: [cat-b]\nrelations:\n  - {type: 搭載, target: dev-b}\n'),
    );
    runBuild(envMain);
    expect(readMain('dev-b/index.html')).toContain('機器A');
    expectConsistent();
  }, 600000);

  it('シナリオ4: 転送追加（赤リンクが実リンクになる）', () => {
    fs.writeFileSync(path.join(root, 'data/redirects.yaml'), 'legacy-dev: dev-b\n');
    runBuild(envMain);
    const a = readMain('dev-a/index.html');
    expect(a).toContain('href="/dev-b/"');
    expect(a).not.toContain('/legacy-dev/');
    expectConsistent();
  }, 600000);

  it('シナリオ5: メディア追加（台帳の変更が指紋に効く）', () => {
    const sha = 'f'.repeat(64);
    const commit = '0123456789abcdef0123456789abcdef01234567';
    fs.writeFileSync(
      path.join(root, 'media-manifest.json'),
      JSON.stringify({
        version: 1,
        repos: {},
        byHash: { [sha]: { repo: 'SmileTabLabo/wiki-media-f', path: `ff/${sha}.png`, commit, size: 100 } },
      }),
    );
    fs.writeFileSync(
      path.join(root, 'content/device/dev-a.md'),
      page('機器A', `本文A [[dev-b]] [[legacy-dev]]\n\n![写真](/m/${sha}.png)`, 'categories: [cat-b]\nrelations:\n  - {type: 搭載, target: dev-b}\n'),
    );
    runBuild(envMain);
    expect(readMain('dev-a/index.html')).toContain(
      `https://cdn.jsdelivr.net/gh/SmileTabLabo/wiki-media-f@${commit}/ff/${sha}.png`,
    );
    expectConsistent();
  }, 600000);

  it('シナリオ6: ページ削除', () => {
    fs.rmSync(path.join(root, 'content/device/dev-b.md'));
    // 転送先が消える場合は転送も外す（転送先不在は検証エラーになるため）
    fs.writeFileSync(path.join(root, 'data/redirects.yaml'), '# 転送なし\n');
    runBuild(envMain);
    expect(fs.existsSync(path.join(distMain(), 'dev-b/index.html'))).toBe(false);
    expect(readMain('dev-a/index.html')).toContain('redlink');
    expectConsistent();
  }, 600000);
});

describe('最近の更新: 古い側のページがコミット追加で変わらない（N-2）', () => {
  let root2: string;
  let env2: NodeJS.ProcessEnv;
  let env2Full: NodeJS.ProcessEnv;

  function git(args: string[], extraEnv: Record<string, string> = {}) {
    return execFileSync('git', args, {
      cwd: root2,
      encoding: 'utf-8',
      env: { ...process.env, ...extraEnv },
    });
  }
  function commitN(n: number) {
    const file = path.join(root2, `content/device/p-${n % 3}.md`);
    fs.appendFileSync(file, `行 ${n}\n`);
    git(['add', '-A']);
    const date = new Date(1764000000000 + n * 60000).toISOString();
    git(
      ['-c', 'user.name=yuma shimizu', '-c', 'user.email=46545607+mouseos@users.noreply.github.com',
        'commit', '-q', '-m', `更新 ${n}`],
      { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    );
  }

  beforeAll(() => {
    root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-inc-git-'));
    const content = path.join(root2, 'content');
    fs.mkdirSync(path.join(content, 'device'), { recursive: true });
    for (let i = 0; i < 3; i++) {
      fs.writeFileSync(path.join(content, `device/p-${i}.md`), page(`ページ${i}`, `本文${i}`));
    }
    const dataDir = path.join(root2, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'redirects.yaml'), '# なし\n');
    git(['init', '-q', '-b', 'master']);
    for (let n = 0; n < 130; n++) commitN(n);
    const base = { ...process.env, CONTENT_DIR: content, DATA_DIR: dataDir };
    env2 = {
      ...base,
      STL_DIST_DIR: path.join(root2, 'dist'),
      STL_CACHE_DIR: path.join(root2, 'cache'),
      STL_SEARCH_OUT: path.join(root2, 'search'),
    };
    env2Full = {
      ...base,
      STL_DIST_DIR: path.join(root2, 'full-dist'),
      STL_CACHE_DIR: path.join(root2, 'full-cache'),
      STL_SEARCH_OUT: path.join(root2, 'full-search'),
    };
  }, 300000);

  afterAll(() => {
    fs.rmSync(root2, { recursive: true, force: true });
  });

  it('古いチャンクは不変で、全ビルドとも一致する', () => {
    runBuild(env2);
    const d = path.join(root2, 'dist');
    const p3Before = fs.readFileSync(path.join(d, 'recent/p/3/index.html'), 'utf-8');
    const p2Before = fs.readFileSync(path.join(d, 'recent/p/2/index.html'), 'utf-8');
    const topBefore = fs.readFileSync(path.join(d, 'recent/index.html'), 'utf-8');
    commitN(130);
    runBuild(env2);
    expect(fs.readFileSync(path.join(d, 'recent/p/3/index.html'), 'utf-8')).toBe(p3Before);
    expect(fs.readFileSync(path.join(d, 'recent/p/2/index.html'), 'utf-8')).toBe(p2Before);
    const topAfter = fs.readFileSync(path.join(d, 'recent/index.html'), 'utf-8');
    expect(topAfter).not.toBe(topBefore);
    expect(topAfter).toContain('更新 130');
    runBuild(env2Full, ['--full']);
    expectSameTrees(d, path.join(root2, 'full-dist'));
    expectSameTrees(path.join(root2, 'search'), path.join(root2, 'full-search'), true);
  }, 600000);

  it('50件の境目をまたぐと総数が変わり、全ページが正しく作り直される（M-1）', () => {
    // 前のテストで131件（3ページ）。151件まで足すと4ページになる。
    // 総数が指紋に入っていないと、古いチャンクの出力先とナビがずれたまま
    // 残り、最終ページが欠ける。
    for (let n = 131; n < 151; n++) commitN(n);
    runBuild(env2);
    const d = path.join(root2, 'dist');
    // 行（コミット×ページ）単位で平らにして50行ずつ割るため、
    // 最古のチャンクは「コミット0の3行＋コミット1〜47」で p/4 になり、ナビの総数が 4 になる
    const p4 = fs.readFileSync(path.join(d, 'recent/p/4/index.html'), 'utf-8');
    expect(p4).toContain('更新 0');
    expect(p4).toContain('更新 47');
    expect(p4).not.toContain('更新 48');
    expect(p4).toContain('4 / 4');
    // p/2 はコミット98〜147、ナビも総数4で描き直されている
    const p2 = fs.readFileSync(path.join(d, 'recent/p/2/index.html'), 'utf-8');
    expect(p2).toContain('更新 100');
    expect(p2).toContain('2 / 4');
    // 最新ページはコミット148〜150のチャンク
    const top = fs.readFileSync(path.join(d, 'recent/index.html'), 'utf-8');
    expect(top).toContain('更新 150');
    expect(top).toContain('更新 148');
    expect(top).not.toContain('更新 147');
    runBuild(env2Full, ['--full']);
    expectSameTrees(d, path.join(root2, 'full-dist'));
    expectSameTrees(path.join(root2, 'search'), path.join(root2, 'full-search'), true);
  }, 600000);
});
