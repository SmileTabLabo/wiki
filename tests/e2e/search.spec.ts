import { test, expect } from '@playwright/test';

test('全文検索: 「シリアルコンソール」で対象ページが先頭に出る', async ({ page }) => {
  await page.goto('/search/?q=シリアルコンソール');
  const first = page.locator('#search-results li.mw-search-result .mw-search-result-heading a').first();
  await expect(first).toBeVisible();
  await expect(first).toHaveAttribute('href', '/uart-console/');
});

test('全文検索: 存在しない語は0件', async ({ page }) => {
  await page.goto('/search/?q=xyznotfound');
  // 0件の案内は件数の行ではなく結果欄に出る（search.ts の実装どおり）
  await expect(page.locator('#search-info')).toHaveText('問い合わせに合致する検索結果はありませんでした。');
  await expect(page.locator('#search-results li')).toHaveCount(0);
});
