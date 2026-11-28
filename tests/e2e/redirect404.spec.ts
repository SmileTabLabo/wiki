import { test, expect } from '@playwright/test';

test('404: 存在しないページは 404 のまま', async ({ page }) => {
  await page.goto('/no-such-page-xyz/');
  await expect(page.locator('h1')).toHaveText('ページが見つかりません');
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/no-such-page-xyz/);
});

test('404: 転送シャードに一致すれば転送される', async ({ page }) => {
  // zenpad-3s-10 は data/redirects.yaml の転送（z581kl へ）。
  // 静的サーバーは _redirects を解釈しないため、404 ページの JS が拾う経路を検証する。
  await page.goto('/zenpad-3s-10/');
  await expect(page).toHaveURL(/\/z581kl\/$/, { timeout: 10000 });
});
