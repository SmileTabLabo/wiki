import { defineConfig } from 'astro/config';
import { siteConfig } from './site.config.mjs';

export default defineConfig({
  output: 'static',
  trailingSlash: 'always',
  base: siteConfig.SITE_BASE,
  // 差分ビルド（W-20）では出力先を分ける。未指定なら dist。
  outDir: process.env.STL_OUT_DIR ?? 'dist',
  build: {
    // CSP（W-24）のため inline の style を出さない
    inlineStylesheets: 'never',
  },
  vite: {
    build: {
      // 小さいスクリプトもインライン化せず外部ファイルにする（W-24）
      assetsInlineLimit: 0,
    },
  },
});
