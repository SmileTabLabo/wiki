import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { slugProblem, filenameProblem, cleanText, isValidSlug } from '../src/lib/slug.js';

describe('slugProblem', () => {
  it('正常な slug', () => {
    expect(slugProblem('z581kl')).toBeNull();
    expect(slugProblem('a-b-c1')).toBeNull();
    expect(isValidSlug('mt8176')).toBe(true);
  });
  it('不正な形式', () => {
    for (const s of ['ABC', 'a_b', 'a--b', '-a', 'a-', 'a/b', '.', '..', 'a b', 'あ']) {
      expect(slugProblem(s), s).not.toBeNull();
    }
  });
  it('予約語', () => {
    for (const s of ['admin', 'api', 'search', 'm', 'p', 'all', '404', 'index']) {
      expect(slugProblem(s), s).toMatch(/予約語/);
    }
  });
  it('長さ上限', () => {
    expect(slugProblem('a'.repeat(64))).toBeNull();
    expect(slugProblem('a'.repeat(65))).toMatch(/64 文字を超えています/);
  });
});

describe('filenameProblem', () => {
  it('正常', () => {
    expect(filenameProblem('z581kl.md')).toBeNull();
  });
  it('非 ASCII', () => {
    expect(filenameProblem('あ.md')).toMatch(/非 ASCII/);
  });
});

describe('cleanText', () => {
  it('双方向制御文字とゼロ幅文字を除く', () => {
    expect(cleanText('a\u202Eb\u200Bc')).toBe('abc');
    expect(cleanText('通常の文字列')).toBe('通常の文字列');
  });
});
