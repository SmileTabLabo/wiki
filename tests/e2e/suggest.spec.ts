import { test, expect } from '@playwright/test';

test('候補: 型番でページが提案される', async ({ page }) => {
  await page.goto('/');
  const input = page.locator('#site-search-input');
  await input.fill('MT8176');
  const link = page.locator('#search-suggestions a', { hasText: 'MediaTek MT8176' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '/mt8176/');
});

test('候補: 全角入力でも提案される', async ({ page }) => {
  await page.goto('/');
  await page.locator('#site-search-input').fill('ＭＴ８１７６');
  await expect(page.locator('#search-suggestions a').first()).toBeVisible();
});

test('候補: 悪意のある入力でも要素が注入されない', async ({ page }) => {
  await page.goto('/');
  await page.locator('#site-search-input').fill('<img src=x onerror=alert(1)>');
  await page.waitForTimeout(500);
  const injected = await page.locator('#search-suggestions img, #search-suggestions script').count();
  expect(injected).toBe(0);
});
