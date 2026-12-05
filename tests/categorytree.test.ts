import { describe, it, expect } from 'vitest';
import { getGraph } from '../src/lib/graph';
import { childCategoriesTreeHtml } from '../src/lib/categorypage';

describe('childCategoriesTreeHtml（Q3-7: CategoryTree の表示）', () => {
  it('下位カテゴリに ▸ と件数が出る（箇条書きの点はない）', () => {
    const g = getGraph();
    const tablet = g.bySlug.get('tablet')!;
    const html = childCategoriesTreeHtml(tablet);
    expect(html).toContain('mw-category-tree');
    expect(html).toContain('▸');
    expect(html).toContain('href="/android-tablet/"');
    // android-tablet は下位カテゴリ（zenpad）を持つので青の ▸
    expect(html).toContain('mw-category-tree-toggle mw-category-tree-has-children');
    // 件数が出る（下位カテゴリ数・ページ数のどちらか）
    expect(html).toMatch(/\(\d+(サブカテゴリ|ページ)/);
    // 頭文字分けの一覧ではない
    expect(html).not.toContain('mw-category-group');
  });

  it('下位カテゴリがないカテゴリは空文字を返す', () => {
    const g = getGraph();
    const zenpad = g.bySlug.get('zenpad')!;
    expect(g.catChildren.get('zenpad')?.length ?? 0).toBe(0);
    expect(childCategoriesTreeHtml(zenpad)).toBe('');
  });
});
