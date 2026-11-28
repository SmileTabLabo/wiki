import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { normalizeText, shardKey, registrationKeys, queryKeys } from '../src/lib/normalize.js';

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

describe('registrationKeys（N-15 / M-6）', () => {
  it('空白で区切った語ごとに登録する', () => {
    expect([...registrationKeys('ASUS ZenPad 3S 10')]).toEqual(expect.arrayContaining(['as', 'ze', '3s', '10']));
  });
  it('数字の連なりの開始位置も登録する（型番の途中から引ける）', () => {
    expect([...registrationKeys('MT8176')]).toEqual(expect.arrayContaining(['mt', '81']));
    expect([...registrationKeys('Z581KL')]).toEqual(expect.arrayContaining(['z5', '58']));
    expect([...registrationKeys('型番X12345')]).toEqual(expect.arrayContaining(['12']));
  });
  it('漢字の直後の数字列と数字だけの語は、語頭キー以外に登録しない', () => {
    expect([...registrationKeys('第12345話')]).not.toContain('12');
    expect([...registrationKeys('12345')]).toEqual(expect.arrayContaining(['12', '123']));
  });
  it('先頭が数字なら重複登録しない', () => {
    expect([...registrationKeys('8176')]).toEqual(expect.arrayContaining(['81', '817']));
  });
  it('3文字キーも登録し、シャードの偏りを均す（M-6）', () => {
    expect([...registrationKeys('MT8176')]).toEqual(expect.arrayContaining(['mt8', '817']));
    expect([...registrationKeys('X100')]).toEqual(expect.arrayContaining(['x1', 'x10', '10', '100']));
    expect([...registrationKeys('ASUS ZenPad')]).toEqual(expect.arrayContaining(['asu', 'zen']));
  });
});

describe('queryKeys（M-6）', () => {
  it('3文字以上の語は3文字キーだけを返す', () => {
    expect([...queryKeys('MT8176')]).toEqual(['mt8', '817']);
    expect([...queryKeys('X100')]).toEqual(['x10', '100']);
    expect([...queryKeys('8176')]).toEqual(['817']);
  });
  it('2文字の語は2文字キーを返す', () => {
    expect([...queryKeys('MT')]).toEqual(['mt']);
    expect([...queryKeys('81')]).toEqual(['81']);
  });
  it('問い合わせのキーは必ず登録キーに含まれる', () => {
    for (const v of ['MT8176', 'Z581KL', 'ASUS ZenPad 3S 10', 'X100', '8176', 'MT', '型番X12345']) {
      const reg = registrationKeys(v);
      for (const k of queryKeys(v)) expect(reg.has(k)).toBe(true);
    }
  });
});
