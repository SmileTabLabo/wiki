import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore JS モジュール
import { normalizeText, shardKey } from '../src/lib/normalize.js';
// @ts-ignore JS モジュール
import { tokenize } from '../src/lib/tokenize.js';
// @ts-ignore JS モジュール
import { fnv1a, shardOf, scoreResults } from '../src/lib/search-core.js';

let out: string;
let manifest: any;

function readJson(rel: string) {
  return JSON.parse(fs.readFileSync(path.join(out, rel), 'utf-8'));
}

function fullTextSearch(q: string): string[] {
  const tokens = [...new Set(tokenize(q))];
  const list = tokens.map((term: string) => ({
    term,
    postings: readJson(`t/${shardOf(term, manifest.termShards)}.json`)[term] ?? {},
  }));
  return scoreResults(list, manifest.docCount).map((h: any) => h.slug);
}

beforeAll(() => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-index-'));
  const emptyDist = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-dist-'));
  execFileSync('node', ['scripts/build-index.mjs', '--dist', emptyDist, '--out', out], {
    cwd: process.cwd(),
    encoding: 'utf-8',
  });
  manifest = readJson('manifest.json');
}, 60000);

afterAll(() => {
  fs.rmSync(out, { recursive: true, force: true });
});

describe('build-index の出力', () => {
  it('manifest にハッシュと件数がある', () => {
    expect(manifest.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(manifest.docCount).toBeGreaterThan(0);
    expect(manifest.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('ファイルごとのハッシュ表は files.json に分離されている（M-6）', () => {
    expect(manifest.files).toBeUndefined();
    const files = readJson('files.json');
    expect(files['manifest.json']).toBeUndefined();
    expect(files['catgraph.json']).toMatch(/^[0-9a-f]{64}$/);
  });

  it('構造化候補: 型番で引ける', () => {
    const shard = readJson(`s/${shardKey(normalizeText('MT8176'))}.json`);
    const entry = shard.find((e: any[]) => e[0] === 'mt8176');
    expect(entry).toBeTruthy();
    expect(entry[1]).toBe('MediaTek MT8176');
  });

  it('names: 正規化した型番 → slug', () => {
    const names = readJson(`names/${shardKey('mt8176')}.json`);
    expect(names['mt8176']).toBe('mt8176');
  });

  it('構造化候補: 型番の数字部分から引ける（N-15）', () => {
    const shard = readJson('s/81.json');
    expect(shard.some((e: any[]) => e[0] === 'mt8176')).toBe(true);
  });

  it('構造化候補: 名称の2語目から引ける（N-15）', () => {
    const shard = readJson('s/ze.json');
    const entry = shard.find((e: any[]) => e[0] === 'z581kl');
    expect(entry).toBeTruthy();
    expect(entry[1]).toContain('ZenPad');
  });

  it('構造化候補: カテゴリ名が項目に含まれる（N-15）', () => {
    const shard = readJson(`s/${shardKey(normalizeText('MT8176'))}.json`);
    const entry = shard.find((e: any[]) => e[0] === 'mt8176');
    expect(entry[7].length).toBeGreaterThan(0);
  });

  it('転送シャード', () => {
    const red = readJson(`redirects/${shardKey('zenpad-3s-10')}.json`);
    expect(red['zenpad-3s-10']).toBe('z581kl');
  });

  it('catgraph にカテゴリ関係があり、所属は catmembers にある', () => {
    const cg = readJson('catgraph.json');
    expect(cg.categories['tablet']).toBeTruthy();
    const members = readJson(`catmembers/${shardKey('tablet')}.json`);
    expect(members['tablet']).toContain('z581kl');
  });

  it('backlinks に逆引きがある', () => {
    const back = readJson(`backlinks/${shardKey('mt8176')}.json`);
    expect(back['mt8176']).toContain('z581kl');
  });

  it('全文検索: 「シリアルコンソール」は uart-console が先頭', () => {
    const hits = fullTextSearch('シリアルコンソール');
    expect(hits[0]).toBe('uart-console');
    expect(hits).not.toContain('z581kl-lineageos');
  });

  it('全文検索: 存在しない語はヒットしない', () => {
    expect(fullTextSearch('xyznotfound')).toEqual([]);
  });

  it('_headers がある', () => {
    const h = fs.readFileSync(path.join(out, '_headers'), 'utf-8');
    expect(h).toContain('Access-Control-Allow-Origin: https://smiletablabo.pages.dev');
  });
});

describe('よく出る語の除外（計画 R-12）', () => {
  let out3: string;
  let manifest3: any;

  beforeAll(() => {
    out3 = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-index-stop-'));
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-stop-'));
    const content = path.join(base, 'content/device');
    fs.mkdirSync(content, { recursive: true });
    for (let i = 0; i < 60; i++) {
      // 全ページに出る語（共通）と、2割超〜5割以下に出る語（中頻度、20ページ=33%）
      const mid = i < 20 ? '中頻度の語です。' : '';
      fs.writeFileSync(
        path.join(content, `p-${i}.md`),
        `---\nname: ページ${i}\n---\n共通の定型文です。unique${i} です。${mid}\n`,
      );
    }
    const emptyDist = path.join(base, 'dist');
    fs.mkdirSync(emptyDist, { recursive: true });
    execFileSync('node', ['scripts/build-index.mjs', '--dist', emptyDist, '--out', out3], {
      cwd: process.cwd(),
      encoding: 'utf-8',
      env: {
        ...process.env,
        CONTENT_DIR: path.join(base, 'content'),
        DATA_DIR: path.join(base, 'data'),
        STL_CACHE_DIR: path.join(base, 'cache'),
      },
    });
    manifest3 = JSON.parse(fs.readFileSync(path.join(out3, 'manifest.json'), 'utf-8'));
    fs.rmSync(base, { recursive: true, force: true });
  }, 60000);

  afterAll(() => {
    fs.rmSync(out3, { recursive: true, force: true });
  });

  it('全ページに出る語は stopTerms に入り、転置リストに無い', () => {
    expect(manifest3.stopTerms).toContain('共通');
    // 1ページだけの語は索引に残る
    expect(manifest3.stopTerms).not.toContain('unique0');
    const shard = JSON.parse(
      fs.readFileSync(path.join(out3, `t/${shardOf('共通', manifest3.termShards)}.json`), 'utf-8'),
    );
    expect(shard['共通']).toBeUndefined();
    const shard2 = JSON.parse(
      fs.readFileSync(path.join(out3, `t/${shardOf('unique0', manifest3.termShards)}.json`), 'utf-8'),
    );
    expect(shard2['unique0']).toBeTruthy();
  });

  it('除外語の転置リストは専用ファイル（x/）に保持され、その語だけで検索できる（M-3）', () => {
    const hex = fnv1a('共通').toString(16);
    const x = JSON.parse(fs.readFileSync(path.join(out3, `x/${hex}.json`), 'utf-8'));
    const postings = x['共通'];
    expect(postings).toBeTruthy();
    expect(Object.keys(postings)).toHaveLength(60);
    const hits = scoreResults([{ term: '共通', postings }], manifest3.docCount);
    expect(hits).toHaveLength(60);
  });

  it('除外語の転置リストは tf 上位 K 件だけに絞られる（Q-1）', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-stop-topk-'));
    const content = path.join(base, 'content/device');
    fs.mkdirSync(content, { recursive: true });
    for (let i = 0; i < 60; i++) {
      // ページ番号が大きいほど「共通」の出現回数（tf）が多い
      fs.writeFileSync(
        path.join(content, `p-${i}.md`),
        `---\nname: ページ${i}\n---\n${'共通'.repeat(i + 1)} unique${i}\n`,
      );
    }
    const emptyDist = path.join(base, 'dist');
    fs.mkdirSync(emptyDist, { recursive: true });
    const out5 = path.join(base, 'out');
    execFileSync('node', ['scripts/build-index.mjs', '--dist', emptyDist, '--out', out5], {
      cwd: process.cwd(),
      encoding: 'utf-8',
      env: {
        ...process.env,
        CONTENT_DIR: path.join(base, 'content'),
        DATA_DIR: path.join(base, 'data'),
        STL_CACHE_DIR: path.join(base, 'cache'),
        STL_STOP_TOP_K: '10',
      },
    });
    const manifest = JSON.parse(fs.readFileSync(path.join(out5, 'manifest.json'), 'utf-8'));
    expect(manifest.stopTerms).toContain('共通');
    expect(manifest.stopTopK).toBe(10);
    const hex = fnv1a('共通').toString(16);
    const x = JSON.parse(fs.readFileSync(path.join(out5, `x/${hex}.json`), 'utf-8'));
    const postings = x['共通'];
    expect(Object.keys(postings)).toHaveLength(10);
    // tf が最大の p-59 が入り、最小の p-0 は入らない
    expect(postings['p-59']).toBeTruthy();
    expect(postings['p-0']).toBeUndefined();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('大きい除外語ファイルは投稿リスト自体が分割される（W-17: 1ファイル上限）', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-stop-split-'));
    const content = path.join(base, 'content/device');
    fs.mkdirSync(content, { recursive: true });
    for (let i = 0; i < 60; i++) {
      fs.writeFileSync(
        path.join(content, `p-${i}.md`),
        `---\nname: ページ${i}\n---\n共通の定型文です。unique${i} です。\n`,
      );
    }
    const emptyDist = path.join(base, 'dist');
    fs.mkdirSync(emptyDist, { recursive: true });
    const out4 = path.join(base, 'out');
    execFileSync('node', ['scripts/build-index.mjs', '--dist', emptyDist, '--out', out4], {
      cwd: process.cwd(),
      encoding: 'utf-8',
      env: {
        ...process.env,
        CONTENT_DIR: path.join(base, 'content'),
        DATA_DIR: path.join(base, 'data'),
        STL_CACHE_DIR: path.join(base, 'cache'),
        STL_SPLIT_LIMIT: '1200',
      },
    });
    const hex = fnv1a('共通').toString(16);
    const head = JSON.parse(fs.readFileSync(path.join(out4, `x/${hex}.json`), 'utf-8'));
    expect(typeof head.split).toBe('number');
    expect(head.split).toBeGreaterThan(1);
    const merged: Record<string, number> = {};
    for (let i = 0; i < head.split; i++) {
      const part = JSON.parse(fs.readFileSync(path.join(out4, `x/${hex}.${i}.json`), 'utf-8'));
      Object.assign(merged, part['共通']);
    }
    expect(Object.keys(merged)).toHaveLength(60);
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('大きい t/ シャードは分割され、1語の転置リスト自体も割れる（W-17）', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-tshard-'));
    const content = path.join(base, 'content/device');
    fs.mkdirSync(content, { recursive: true });
    // 語句は半分（150/300）のページに出る中頻度語。除外（5割超）にはならない
    for (let i = 0; i < 300; i++) {
      const mid = i < 150 ? '対象の語句を含む。' : '';
      fs.writeFileSync(
        path.join(content, `p-${i}.md`),
        `---\nname: ページ${i}\n---\n定型の文です。unique${i} です。${mid}\n`,
      );
    }
    const emptyDist = path.join(base, 'dist');
    fs.mkdirSync(emptyDist, { recursive: true });
    const out = path.join(base, 'out');
    execFileSync('node', ['scripts/build-index.mjs', '--dist', emptyDist, '--out', out], {
      cwd: process.cwd(),
      encoding: 'utf-8',
      env: {
        ...process.env,
        CONTENT_DIR: path.join(base, 'content'),
        DATA_DIR: path.join(base, 'data'),
        STL_CACHE_DIR: path.join(base, 'cache'),
        STL_SPLIT_LIMIT: '1200',
      },
    });
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf-8'));
    expect(manifest.stopTerms).not.toContain('語句');
    const n = shardOf('語句', manifest.termShards);
    const head = JSON.parse(fs.readFileSync(path.join(out, `t/${n}.json`), 'utf-8'));
    expect(typeof head.split).toBe('number');
    // 語ごとに投稿を結合すると、語句の転置リストが全件戻る
    const merged: Record<string, Record<string, number>> = {};
    for (let i = 0; i < head.split; i++) {
      const partPath = path.join(out, `t/${n}.${i}.json`);
      expect(fs.statSync(partPath).size).toBeLessThanOrEqual(1200 + 64);
      const part = JSON.parse(fs.readFileSync(partPath, 'utf-8'));
      for (const [t2, p2] of Object.entries(part)) {
        merged[t2] = { ...(merged[t2] ?? {}), ...(p2 as Record<string, number>) };
      }
    }
    expect(Object.keys(merged['語句'] ?? {})).toHaveLength(150);
    const hits = scoreResults([{ term: '語句', postings: merged['語句'] }], manifest.docCount);
    expect(hits).toHaveLength(150);
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('5割以下に出る語は除外されず転置リストに残る（M-3: 基準は2割から5割へ）', () => {
    expect(manifest3.stopTerms).not.toContain('中頻');
    const shard = JSON.parse(
      fs.readFileSync(path.join(out3, `t/${shardOf('中頻', manifest3.termShards)}.json`), 'utf-8'),
    );
    expect(Object.keys(shard['中頻'] ?? {})).toHaveLength(20);
  });
});

describe('大きいシャードの分割（W-17）', () => {
  it('上限を超えたシャードは {"split": N} と分割ファイルになる', () => {
    const out4 = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-index-split-'));
    const emptyDist = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-dist-split-'));
    execFileSync('node', ['scripts/build-index.mjs', '--dist', emptyDist, '--out', out4], {
      cwd: process.cwd(),
      encoding: 'utf-8',
      env: { ...process.env, STL_SPLIT_LIMIT: '100' },
    });
    // 実コンテンツの s/mt（MT8176 のシャード）は 100 バイトを超えるので分割される
    const head = JSON.parse(fs.readFileSync(path.join(out4, 's/mt.json'), 'utf-8'));
    expect(typeof head.split).toBe('number');
    expect(head.split).toBeGreaterThanOrEqual(1);
    const part0 = JSON.parse(fs.readFileSync(path.join(out4, 's/mt.0.json'), 'utf-8'));
    expect(Array.isArray(part0)).toBe(true);
    const all = Array.from({ length: head.split }, (_, i) =>
      JSON.parse(fs.readFileSync(path.join(out4, `s/mt.${i}.json`), 'utf-8')),
    ).flat();
    expect(all.some((e: any[]) => e[0] === 'mt8176')).toBe(true);
    fs.rmSync(out4, { recursive: true, force: true });
    fs.rmSync(emptyDist, { recursive: true, force: true });
  }, 60000);
});

describe('全文索引は本文だけから作る（N-6）', () => {
  let out2: string;
  let manifest2: any;
  const searchIn = (q: string): string[] => {
    const tokens = [...new Set(tokenize(q))];
    const list = tokens.map((term: string) => ({
      term,
      postings: JSON.parse(fs.readFileSync(path.join(out2, `t/${shardOf(term, manifest2.termShards)}.json`), 'utf-8'))[term] ?? {},
    }));
    return scoreResults(list, manifest2.docCount).map((h: any) => h.slug);
  };

  beforeAll(() => {
    out2 = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-index-article-'));
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-dist-article-'));
    fs.mkdirSync(path.join(dist, 'z581kl'), { recursive: true });
    fs.writeFileSync(
      path.join(dist, 'z581kl/index.html'),
      '<html><body><header>共通メニュー文字列ヘッダ</header><main><article><p>固有の本文フレーズ検証用</p></article></main><footer>共通フッタ文字列</footer></body></html>',
    );
    execFileSync('node', ['scripts/build-index.mjs', '--dist', dist, '--out', out2], {
      cwd: process.cwd(),
      encoding: 'utf-8',
    });
    manifest2 = JSON.parse(fs.readFileSync(path.join(out2, 'manifest.json'), 'utf-8'));
    fs.rmSync(dist, { recursive: true, force: true });
  }, 60000);

  afterAll(() => {
    fs.rmSync(out2, { recursive: true, force: true });
  });

  it('ヘッダ・フッタの共通文字列ではヒットしない', () => {
    expect(searchIn('共通メニュー')).not.toContain('z581kl');
    expect(searchIn('共通フッタ')).not.toContain('z581kl');
  });

  it('本文の文字列ではヒットする', () => {
    expect(searchIn('固有の本文')).toContain('z581kl');
  });
});
