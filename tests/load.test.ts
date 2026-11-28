import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore JS モジュール
import { loadContent, LoadError } from '../src/lib/load.js';

function fixture(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-load-'));
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, 'content', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  return path.join(dir, 'content');
}

function expectLoadError(files: Record<string, string>, pattern: RegExp) {
  const contentDir = fixture(files);
  try {
    loadContent(contentDir);
    expect.unreachable('LoadError になるはず');
  } catch (e) {
    expect(e).toBeInstanceOf(LoadError);
    expect((e as InstanceType<typeof LoadError>).errors.join('\n')).toMatch(pattern);
  }
}

const page = (fm: string, body = '本文') => `---\n${fm}\n---\n${body}\n`;

describe('loadContent', () => {
  it('正常なページを読める', () => {
    const dir = fixture({ 'device/a.md': page('name: A') });
    const pages = loadContent(dir);
    expect(pages).toHaveLength(1);
    expect(pages[0].slug).toBe('a');
    expect(pages[0].data.name).toBe('A');
  });

  it('updated が文字列のまま残る', () => {
    const dir = fixture({ 'device/a.md': page('name: A\nupdated: 2026-11-18') });
    const pages = loadContent(dir);
    expect(pages[0].data.updated).toBe('2026-11-18');
  });

  it('---js の front matter はエラー', () => {
    expectLoadError({ 'device/a.md': '---js\nname: A\n---\n本文\n' }, /言語指定は使えません/);
  });

  it('自己参照の別名はエラー', () => {
    expectLoadError({ 'device/a.md': page('a: &x [*x]') }, /YAML の解析に失敗/);
  });

  it('別名爆弾はエラー', () => {
    expectLoadError(
      { 'device/a.md': page('a: &a [1,2,3]\nb: [*a,*a,*a,*a,*a,*a,*a,*a,*a]') },
      /YAML の解析に失敗/,
    );
  });

  it('重複キーはエラー', () => {
    expectLoadError({ 'device/a.md': page('name: A\nname: B') }, /YAML の解析に失敗/);
  });

  it('merge キーはエラー', () => {
    expectLoadError(
      { 'device/a.md': page('base: &b {x: 1}\nderived:\n  <<: *b') },
      /YAML の解析に失敗/,
    );
  });

  it('深さ33以上の入れ子はエラー', () => {
    let fm = 'leaf: 1';
    for (let i = 0; i < 40; i++) fm = `n${i}:\n${fm.replace(/^/gm, '  ')}`;
    expectLoadError({ 'device/a.md': page(fm) }, /深さが 32 を超えています/);
  });

  it('最上位がマッピングでないとエラー', () => {
    expectLoadError({ 'device/a.md': page('- a\n- b') }, /最上位はマッピング/);
  });

  it('slug の重複はコレクションとパスを並べてエラー', () => {
    expectLoadError(
      { 'device/asus.md': page('name: A'), 'maker/asus.md': page('name: B') },
      /slug が重複しています: asus: device \(content\/device\/asus\.md\)、maker \(content\/maker\/asus\.md\)/,
    );
  });

  it('予約語はエラー', () => {
    expectLoadError({ 'device/search.md': page('name: A') }, /予約語/);
  });

  it('大文字や全角の slug はエラー', () => {
    expectLoadError({ 'device/ABC.md': page('name: A') }, /slug の形式が不正/);
    expectLoadError({ 'device/ａ.md': page('name: A') }, /非 ASCII/);
  });

  it('存在しないカテゴリは仮想カテゴリになる', () => {
    const dir = fixture({ 'device/a.md': page('name: A\ncategories: [missing-cat]') });
    const pages = loadContent(dir);
    expect(pages.some((p) => p.slug === 'missing-cat' && p.virtual)).toBe(true);
  });

  it('categories の値が slug 形式でないとエラー', () => {
    expectLoadError(
      { 'device/a.md': page('name: A\ncategories: [Bad Cat]') },
      /categories の値が不正/,
    );
  });
});
