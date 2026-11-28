/**
 * 配信アダプタの入口（W-23）。
 * prepare(dir, target): ビルド成果物を配信先の形式に合わせる。
 * deploy: 実際のアップロード（CI の deploy ジョブからのみ呼ぶ）。
 * 配信先は site.config.mjs の DEPLOY_TARGET で切り替える。
 */
import fs from 'node:fs';
import path from 'node:path';
import { siteConfig } from '../../site.config.mjs';
import { prepareGithubPages } from './github-pages.mjs';
import { deployCloudflarePages } from './cloudflare-pages.mjs';
import { deployR2 } from './r2.mjs';

export function prepareDeploy(dir, target = siteConfig.DEPLOY_TARGET) {
  if (target === 'github-pages') {
    prepareGithubPages(dir);
  }
  // cloudflare-pages / r2 は _headers・_redirects をそのまま使うため変換なし
}

function loadDeployConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'deploy.config.json'), 'utf-8'));
  } catch {
    return {};
  }
}

async function main() {
  const args = process.argv.slice(2);
  const val = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
  };
  const dir = path.resolve(process.cwd(), val('--dir', 'dist'));
  const searchDir = path.resolve(process.cwd(), val('--search-dir', 'out/search'));
  const target = siteConfig.DEPLOY_TARGET;
  const cfg = loadDeployConfig();
  prepareDeploy(dir, target);
  if (target === 'cloudflare-pages') {
    deployCloudflarePages({
      dir,
      searchDir: fs.existsSync(searchDir) ? searchDir : null,
      siteProject: cfg.cloudflare?.siteProject ?? 'stl',
      searchProject: cfg.cloudflare?.searchProject ?? 'stl-search',
    });
  } else if (target === 'r2') {
    const r2cfg = {
      endpoint: process.env.R2_ENDPOINT,
      bucket: process.env.R2_BUCKET,
      accessKey: process.env.R2_ACCESS_KEY_ID,
      secretKey: process.env.R2_SECRET_ACCESS_KEY,
    };
    if (!r2cfg.endpoint || !r2cfg.bucket || !r2cfg.accessKey || !r2cfg.secretKey) {
      throw new Error('R2 の接続情報（R2_ENDPOINT / R2_BUCKET / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY）が不足しています');
    }
    await deployR2(dir, r2cfg);
  } else if (target === 'github-pages') {
    console.log('[deploy] GitHub Pages 向けの変換まで完了。アップロードはワークフローの actions が行います。');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`[deploy] 失敗: ${e.message}`);
    process.exit(1);
  });
}
