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
