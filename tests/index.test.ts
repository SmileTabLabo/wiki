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
import { shardOf, scoreResults } from '../src/lib/search-core.js';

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

  it('catgraph にカテゴリ関係がある', () => {
    const cg = readJson('catgraph.json');
    expect(cg.categories['tablet']).toBeTruthy();
    expect(cg.directMembers['tablet']).toContain('z581kl');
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
    expect(h).toContain('Access-Control-Allow-Origin: https://stl.pages.dev');
  });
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
