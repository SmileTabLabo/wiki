import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { tokenize, termFrequencies } from '../src/lib/tokenize.js';

describe('tokenize', () => {
  it('CJK は bigram', () => {
    expect(tokenize('シリアルコンソール')).toEqual(['シリ', 'リア', 'アル', 'ルコ', 'コン', 'ンソ', 'ソー', 'ール']);
  });
  it('英数字は単語', () => {
    expect(tokenize('MT8176 は SoC')).toEqual(['mt8176', 'は', 'soc']);
  });
  it('全角英数は NFKC 化される', () => {
    expect(tokenize('ＭＴ８１７６')).toEqual(['mt8176']);
  });
  it('termFrequencies', () => {
    const tf = termFrequencies('テスト テスト 試験');
    expect(tf.get('テス')).toBe(2);
  });
});
