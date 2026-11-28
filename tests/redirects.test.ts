import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { resolveRedirects } from '../src/lib/redirects.js';

describe('resolveRedirects', () => {
  const pages = ['a', 'b', 'c'];
  it('連鎖を解決する', () => {
    const { resolved, errors } = resolveRedirects(pages, { x: 'y', y: 'a' });
    expect(errors).toEqual([]);
    expect(resolved.get('x')).toBe('a');
    expect(resolved.get('y')).toBe('a');
  });
  it('ループはエラー', () => {
    const { errors } = resolveRedirects(pages, { x: 'y', y: 'x' });
    expect(errors.join('')).toMatch(/ループ/);
  });
  it('ページとの衝突はエラー', () => {
    const { errors } = resolveRedirects(pages, { a: 'b' });
    expect(errors.join('')).toMatch(/衝突/);
  });
  it('存在しない転送先はエラー', () => {
    const { errors } = resolveRedirects(pages, { x: 'nope' });
    expect(errors.join('')).toMatch(/存在しません/);
  });
  it('6段の連鎖はエラー', () => {
    const r: Record<string, string> = {};
    const names = ['s1', 's2', 's3', 's4', 's5', 's6'];
    names.forEach((n, i) => (r[n] = names[i + 1] ?? 'a'));
    const { errors } = resolveRedirects(pages, r);
    expect(errors.join('')).toMatch(/長すぎます/);
  });
});
