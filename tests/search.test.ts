import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { fnv1a, planShardCount, shardOf, scoreResults, scoreResultsOr, capTerms, MAX_QUERY_TERMS } from '../src/lib/search-core.js';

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
  it('OR 検索: 和集合を合計スコアで並べる', () => {
    const hits = scoreResultsOr(
      [
        { term: 'a', postings: { x: 5, y: 9 } },
        { term: 'b', postings: { x: 5, z: 1 } },
      ],
      10,
    );
    // 両語に現れる x が合計スコアで最上位
    expect(hits.map((h) => h.slug)).toEqual(['x', 'y', 'z']);
  });
  it('R-1: tf 分布が語ごとに違うと上位 K 件の AND が空になり、OR で代替できる', () => {
    // 除外語の転置リストは語ごとに tf 上位 K 件へ絞られる（Q-1）。
    // 語 A は a 系の文書で tf が高く、語 B は b 系で高い。両方を含む
    // 文書（shared）はどちらの語でも tf が低く、上位 K 件から落ちる
    const K = 3;
    const topK = (postings: Record<string, number>) =>
      Object.fromEntries(
        Object.entries(postings)
          .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
          .slice(0, K),
      );
    const listA = { term: 'a', postings: topK({ a1: 9, a2: 8, a3: 7, shared: 1 }) };
    const listB = { term: 'b', postings: topK({ b1: 9, b2: 8, b3: 7, shared: 1 }) };
    // 絞られたリスト同士は共通部分を持たない
    expect(scoreResults([listA, listB], 100)).toEqual([]);
    // OR の代替表示では、実際に一致する文書が返る
    const hits = scoreResultsOr([listA, listB], 100);
    expect(hits.map((h) => h.slug)).toEqual(['a1', 'b1', 'a2', 'b2', 'a3', 'b3']);
  });
});
