import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { fnv1a, planShardCount, shardOf, scoreResults, capTerms, MAX_QUERY_TERMS } from '../src/lib/search-core.js';

describe('search-core', () => {
  it('fnv1a は決定的', () => {
    expect(fnv1a('テスト')).toBe(fnv1a('テスト'));
    expect(fnv1a('a')).not.toBe(fnv1a('b'));
  });
  it('シャード数は2の冪で増える', () => {
    expect(planShardCount(1000)).toBe(64);
    expect(planShardCount(64 * 100 * 1024 + 1)).toBe(128);
  });
  it('shardOf は範囲内', () => {
    for (const k of ['シリ', 'mt8176', 'z581kl']) {
      const n = shardOf(k, 64);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(64);
    }
  });
  it('AND 検索: 全語を含む文書だけが残る', () => {
    const hits = scoreResults(
      [
        { term: 'a', postings: { d1: 2, d2: 1 } },
        { term: 'b', postings: { d1: 1, d3: 5 } },
      ],
      10,
    );
    expect(hits.map((h) => h.slug)).toEqual(['d1']);
  });
  it('tf が高い方が上位', () => {
    const hits = scoreResults([{ term: 'a', postings: { d1: 1, d2: 9 } }], 10);
    expect(hits[0].slug).toBe('d2');
  });
  it('空の postings は結果なし', () => {
    expect(scoreResults([{ term: 'x', postings: {} }], 10)).toEqual([]);
  });
  it('問い合わせの語数に上限がある（N-16）', () => {
    const many = Array.from({ length: 100 }, (_, i) => `t${i}`);
    const { used, truncated } = capTerms(many);
    expect(used).toHaveLength(MAX_QUERY_TERMS);
    expect(truncated).toBe(true);
    expect(capTerms(['a', 'b']).truncated).toBe(false);
  });
});
