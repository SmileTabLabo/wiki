import { test, expect, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

function sectionRow(page: Page, name: string) {
  return page
    .locator('.article .mw-heading', { has: page.locator('h2', { hasText: name }) })
    .first();
}
function sectionBody(page: Page, name: string) {
  return sectionRow(page, name).locator(
    'xpath=following-sibling::div[contains(@class,"mw-section-body")][1]',
  );
}

test('モバイル: 節は初期状態で閉じ、見出し行のタップで開く', async ({ page }) => {
  await page.goto('/z581kl/');
  const row = sectionRow(page, '分解');
  await expect(row).toBeVisible();
  const toggle = row.locator('.mw-section-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sectionBody(page, '分解')).toHaveAttribute('hidden', 'until-found');
  // 節編集の鉛筆は、節を閉じている間は見えない（M-SEC-4）
  await expect(row.locator('.mw-editsection')).toBeHidden();
  await row.locator('h2').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sectionBody(page, '分解')).not.toHaveAttribute('hidden', 'until-found');
  await expect(row.locator('.mw-editsection')).toBeVisible();
});

test('モバイル: ハッシュ付きで開くと対象の節が開いている', async ({ page }) => {
  await page.goto('/z581kl/#分解');
  const row = sectionRow(page, '分解');
  await expect(row.locator('.mw-section-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(sectionBody(page, '分解')).not.toHaveAttribute('hidden', 'until-found');
});
