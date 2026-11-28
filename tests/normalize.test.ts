import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { normalizeText, shardKey } from '../src/lib/normalize.js';

describe('normalizeText', () => {
  it('全角英数を半角化し小文字にする', () => {
    expect(normalizeText('ＭＴ８１７６')).toBe('mt8176');
  });
  it('空白・ハイフン・中黒・アンダースコアを除く', () => {
    expect(normalizeText('ZenPad 3S-10・テスト_機')).toBe('zenpad3s10テスト機');
  });
  it('シャードキーは先頭2文字', () => {
    expect(shardKey(normalizeText('シリアルコンソール'))).toBe('シリ');
    expect(shardKey('a')).toBe('a');
  });
});
