import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { checkBodyLimits, checkFrontMatterLimits, LIMITS } from '../src/lib/limits.js';

describe('checkBodyLimits', () => {
  it('上限ちょうどは通る', () => {
    const body = `${'x'.repeat(100)} [[a]]`.repeat(1);
    expect(checkBodyLimits(body)).toEqual([]);
    const links = '[[a]]'.repeat(LIMITS.wikiLinks);
    expect(checkBodyLimits(links)).toEqual([]);
  });
  it('[[ ]] が上限を超えると問題になる', () => {
    const links = '[[a]]'.repeat(LIMITS.wikiLinks + 1);
    expect(checkBodyLimits(links).join('')).toMatch(/\[\[ \]\]/);
  });
  it('長い行は問題になる', () => {
    expect(checkBodyLimits('x'.repeat(LIMITS.lineLength + 1)).join('')).toMatch(/1行が/);
  });
  it('専用記法の数が上限を超えると問題になる', () => {
    const body = Array.from({ length: LIMITS.directiveBlocks + 1 }, () => ':::note').join('\n');
    expect(checkBodyLimits(body).join('')).toMatch(/専用記法ブロック/);
  });
});

describe('checkFrontMatterLimits', () => {
  it('categories + parents の合計', () => {
    const ok = { categories: Array.from({ length: 25 }, (_, i) => `c${i}`), parents: Array.from({ length: 25 }, (_, i) => `p${i}`) };
    expect(checkFrontMatterLimits(ok)).toEqual([]);
    const ng = { categories: Array.from({ length: 51 }, (_, i) => `c${i}`) };
    expect(checkFrontMatterLimits(ng).join('')).toMatch(/合計が 50 個/);
  });
  it('status_map の値の制限', () => {
    expect(checkFrontMatterLimits({ status_map: { a: 'ok', b: '', c: 'partial', d: 'ng' } })).toEqual([]);
    expect(checkFrontMatterLimits({ status_map: { a: 'unknown' } }).join('')).toMatch(/status_map の値が不正/);
    expect(checkFrontMatterLimits({ status_map: { a: '変な値' } }).join('')).toMatch(/status_map の値が不正/);
  });
});
