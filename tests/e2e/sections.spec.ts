import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('モバイル: 節は初期状態で閉じ、見出しタップで開く', async ({ page }) => {
  await page.goto('/z581kl/');
  const heading = page.locator('.article h2', { hasText: '分解' }).first();
  await expect(heading).toBeVisible();
  const body = heading.locator('xpath=following-sibling::div[contains(@class,"mw-section-body")][1]');
  await expect(body).toBeHidden();
  await heading.click();
  await expect(body).toBeVisible();
});

test('モバイル: ハッシュ付きで開くと対象の節が開いている', async ({ page }) => {
  await page.goto('/z581kl/#分解');
  const heading = page.locator('.article h2', { hasText: '分解' }).first();
  const body = heading.locator('xpath=following-sibling::div[contains(@class,"mw-section-body")][1]');
  await expect(body).toBeVisible();
});
