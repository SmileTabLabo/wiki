import { describe, it, expect } from 'vitest';
import { buildGraph, extractWikiLinkTargets, stripCodeSegments, blankInlineCode } from '../src/lib/graph';
import type { PageEntry } from '../src/lib/content';

function page(slug: string, collection: string, data: Record<string, any> = {}, body = ''): PageEntry {
  return { slug, collection, data: { name: slug, ...data }, body, path: `content/${collection}/${slug}.md` };
}

describe('buildGraph', () => {
  it('カテゴリの循環でも祖先・子孫が求まる', () => {
    const pages = [
      page('a', 'category', { parents: ['b'] }),
      page('b', 'category', { parents: ['a'] }),
      page('c', 'category', { parents: ['a'] }),
      page('x', 'device', { categories: ['c'] }),
    ];
    const g = buildGraph(pages);
    expect([...g.ancestors('c')].sort()).toEqual(['a', 'b']);
    expect([...g.descendants('a')].sort()).toEqual(['b', 'c']);
    expect(g.allMembers('a').map((p) => p.slug)).toEqual(['x']);
    expect(g.allMembers('b').map((p) => p.slug)).toEqual(['x']);
  });

  it('ひし形の DAG', () => {
    const pages = [
      page('top', 'category'),
      page('l', 'category', { parents: ['top'] }),
      page('r', 'category', { parents: ['top'] }),
      page('bottom', 'category', { parents: ['l', 'r'] }),
      page('x', 'device', { categories: ['bottom'] }),
    ];
    const g = buildGraph(pages);
    expect([...g.ancestors('bottom')].sort()).toEqual(['l', 'r', 'top']);
    expect(g.allMembers('top').map((p) => p.slug)).toEqual(['x']);
  });

  it('転送の連鎖を解決する', () => {
    const g = buildGraph([page('c', 'page')], { a: 'b', b: 'c', loop1: 'loop2', loop2: 'loop1' });
    expect(g.redirectTo.get('a')).toBe('c');
    expect(g.redirectTo.get('b')).toBe('c');
    expect(g.redirectTo.has('loop1')).toBe(false);
  });

  it('関連は関連項目だけから作る（B-7）', () => {
    const pages = [
      page('tablet', 'category'),
      page('dev1', 'device', { device_type: 'tablet', maker: 'asus' }),
      page('asus', 'maker'),
    ];
    const g = buildGraph(pages);
    // device_type は関連ではないので 'tablet' への inRel は付かない
    expect(g.inRel.get('tablet')).toBeUndefined();
    expect(g.inRel.get('asus')).toEqual([{ field: 'maker', from: 'dev1' }]);
  });

  it('slug 形式でない関連値は関連にしない', () => {
    const pages = [
      page('mt', 'component', { cpu: 'ARM Cortex-A72 (2コア)', manufacturer: 'mediatek' }),
      page('mediatek', 'maker'),
    ];
    const g = buildGraph(pages);
    expect(g.outRel.get('mt')).toEqual([{ field: 'manufacturer', target: 'mediatek' }]);
  });

  it('コードブロック内の [[ ]] はリンクに数えない（N-20）', () => {
    const pages = [
      page('a', 'device', {}, '本文 [[b]]\n\n```sh\n[[ -f x ]] && echo ok\n```\n\n`[[c]]` はコード'),
      page('b', 'device'),
      page('c', 'device'),
    ];
    const g = buildGraph(pages);
    expect(g.outLinks.get('a')).toEqual(['b']);
    expect(g.inLinks.get('c')).toBeUndefined();
    expect(extractWikiLinkTargets('~~~\n[[x]]\n~~~\n[[y]]')).toEqual(['y']);
  });

  it('インラインコードの対応付けは CommonMark の規則どおり（同じ長さ同士）', () => {
    // 異なる長さの連なりは閉じにならない（先頭7文字が空白化される）
    expect(blankInlineCode('``a`b`` [[x]]')).toBe(`${' '.repeat(7)} [[x]]`);
    // 閉じのない連なりはそのまま残る
    expect(blankInlineCode('`abc [[x]]')).toBe('`abc [[x]]');
    // 対になったコードの中の [[ ]] は数えない
    expect(extractWikiLinkTargets('`[[a]]` と [[b]]')).toEqual(['b']);
    expect(stripCodeSegments('前 `[[a]]` 後')).toBe(`前 ${' '.repeat(7)} 後`);
  });

  it('閉じのない長いバッククォート連なりでも線形に終わる（M-4）', () => {
    // 行頭に別の文字を置いてフェンスとして扱われないようにし、
    // 9,999個の連なりの後に本文を続けた行を約100行入れる（最悪ケース）
    const line = `x${'`'.repeat(9999)} [[target]]`;
    const body = Array.from({ length: 100 }, () => line).join('\n本文のテキスト。\n');
    const start = Date.now();
    const targets = extractWikiLinkTargets(body);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(1000);
    // 同じ長さの連なり同士が対になってコード範囲になる（CommonMark の規則）。
    // 範囲の外にあるリンクは抽出される
    expect(targets).toHaveLength(50);
    expect(targets[0]).toBe('target');
  });

  it('10,000ページでもグラフ構築が速い', () => {
    const pages: PageEntry[] = [];
    for (let i = 0; i < 10000; i++) {
      pages.push(page(`p${i}`, 'device', { categories: [`c${i % 100}`], maker: `m${i % 50}` }));
    }
    for (let i = 0; i < 100; i++) pages.push(page(`c${i}`, 'category', { parents: ['root'] }));
    for (let i = 0; i < 50; i++) pages.push(page(`m${i}`, 'maker'));
    pages.push(page('root', 'category'));
    const start = Date.now();
    const g = buildGraph(pages);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(g.allMembers('root')).toHaveLength(10000);
  });
});
