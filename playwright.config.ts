import { defineConfig } from '@playwright/test';

/**
 * e2e はビルド済みの dist と out/search を簡易サーバーで配信して行う。
 * 事前に SITE_ORIGIN=http://localhost:4321 SEARCH_ORIGIN=http://localhost:4322 で
 * npm run build しておくこと（CI の e2e ジョブが実施）。
 */
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '*.spec.ts',
  timeout: 30000,
  use: {
    baseURL: 'http://localhost:4321',
  },
  webServer: [
    {
      command: 'node tests/e2e/serve.mjs dist 4321',
      port: 4321,
      reuseExistingServer: true,
    },
    {
      command: 'node tests/e2e/serve.mjs out/search 4322',
      port: 4322,
      reuseExistingServer: true,
    },
  ],
});
