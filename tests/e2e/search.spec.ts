import { test, expect } from '@playwright/test';

test('全文検索: 「シリアルコンソール」で対象ページが先頭に出る', async ({ page }) => {
  await page.goto('/search/?q=シリアルコンソール');
  const first = page.locator('#search-results article h3 a').first();
  await expect(first).toBeVisible();
  await expect(first).toHaveAttribute('href', '/uart-console/');
});

test('全文検索: 存在しない語は0件', async ({ page }) => {
  await page.goto('/search/?q=xyznotfound');
  await expect(page.locator('#search-status')).toHaveText('一致するページはありません。');
});
