import { describe, it, expect } from 'vitest';
// @ts-ignore JS モジュール
import { pageUrl, allMembersUrl, recentUrl, searchPageUrl, editUrl, newPageUrl, historyUrl, commitUrl } from '../src/lib/url.js';

describe('url', () => {
  it('pageUrl', () => {
    expect(pageUrl('z581kl')).toBe('/z581kl/');
    expect(pageUrl('z581kl', { page: 2 })).toBe('/z581kl/p/2/');
    expect(allMembersUrl('asus')).toBe('/asus/all/');
    expect(allMembersUrl('asus', 3)).toBe('/asus/all/3/');
  });
  it('recentUrl', () => {
    expect(recentUrl()).toBe('/recent/');
    expect(recentUrl(2)).toBe('/recent/p/2/');
  });
  it('searchPageUrl はクエリをエンコードする', () => {
    expect(searchPageUrl('a b&c')).toBe('/search/?q=a%20b%26c');
  });
  it('editUrl / newPageUrl', () => {
    expect(editUrl('device', 'z581kl')).toBe('https://stl-editor.smiletablabo.workers.dev/admin/#/edit/device/z581kl');
    expect(newPageUrl('new-page')).toBe('https://stl-editor.smiletablabo.workers.dev/admin/#/new?slug=new-page');
  });
  it('historyUrl / commitUrl', () => {
    expect(historyUrl('content/device/z581kl.md')).toBe(
      'https://github.com/SmileTabLabo/wiki/commits/master/content/device/z581kl.md',
    );
    expect(commitUrl('abc123')).toBe('https://github.com/SmileTabLabo/wiki/commit/abc123');
  });
});
