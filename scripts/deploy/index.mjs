/**
 * 配信アダプタの入口（W-23）。
 * prepare(dir, target): ビルド成果物を配信先の形式に合わせる。
 * deploySite(): 実際のアップロード。CLI 入口は cli.mjs（N-18）。
 * 配信先は site.config.mjs の DEPLOY_TARGET で切り替える。
 */
import fs from 'node:fs';
import path from 'node:path';
import { siteConfig } from '../../site.config.mjs';
import { prepareGithubPages } from './github-pages.mjs';
import { deployCloudflarePages, checkStaticBudget } from './cloudflare-pages.mjs';
import { deployR2 } from './r2.mjs';
import { createReleaseManifest, assertAdmission, verifyRelease } from '../release-manifest.mjs';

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

export function bundleSearch(dir, searchDir, expectedCommit = '') {
  if (expectedCommit && !/^[a-f0-9]{40}$/.test(expectedCommit)) throw new Error('公開版のGitコミットが不正です');
  if (!searchDir || !fs.statSync(searchDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('公開用の検索索引がありません');
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(searchDir, 'manifest.json'), 'utf-8'));
  if (!manifest.hash || (expectedCommit && manifest.sourceCommit !== expectedCommit)) {
    throw new Error('検索索引の版が公開するコミットと一致しません');
  }
  const indexRoot = path.join(dir, '_wiki-index');
  const out = expectedCommit ? path.join(indexRoot, expectedCommit) : indexRoot;
  if (fs.existsSync(indexRoot)) throw new Error('公開用の検索索引パスが既存成果物と衝突しました');
  if (expectedCommit) fs.mkdirSync(indexRoot);
  fs.cpSync(searchDir, out, {
    recursive: true,
    filter: (source) => path.relative(searchDir, source) !== '_headers',
  });
}

/** Stamp only final HTML, not Astro's fingerprints or cached output. */
export function stampSearchOrigin(dir, origin, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('公開版のGitコミットが不正です');
  const marker = `name="stl-search-origin" content="${origin}"`;
  const replacement = `name="stl-search-origin" content="${origin}/${revision}"`;
  let stamped = 0;
  for (const rel of fs.readdirSync(dir, { recursive: true })) {
    if (!rel.endsWith('.html')) continue;
    const p = path.join(dir, rel);
    if (!fs.lstatSync(p).isFile()) continue;
    const html = fs.readFileSync(p, 'utf-8');
    if (html.includes(marker)) {
      fs.writeFileSync(p, html.replaceAll(marker, replacement));
      stamped++;
    }
  }
  if (!stamped) throw new Error('公開用HTMLに索引の接続先がありません');
  return stamped;
}

export function prepareRelease({ dir, searchDir }) {
  const target = siteConfig.DEPLOY_TARGET;
  const sourceCommit = process.env.GITHUB_SHA || '';
  if (!['cloudflare-pages', 'github-pages'].includes(target)) {
    throw new Error('無料公開の成果物にはPagesの配信先を指定してください');
  }
  if (siteConfig.SEARCH_BUNDLED) {
    bundleSearch(dir, searchDir, sourceCommit);
    if (sourceCommit) stampSearchOrigin(dir, siteConfig.SEARCH_ORIGIN, sourceCommit);
  }
  prepareDeploy(dir, target);
  const site = createReleaseManifest(dir, { sourceCommit, base: siteConfig.SITE_BASE, requireIndex: siteConfig.SEARCH_BUNDLED });
  assertAdmission(site, target);
  const canMirror = searchDir && fs.existsSync(searchDir);
  const mirror = canMirror ? createReleaseManifest(searchDir, { sourceCommit }) : null;
  if (mirror) {
    assertAdmission(mirror, 'cloudflare-pages');
    checkStaticBudget(searchDir);
  }
  return { version: 1, target, site, mirror };
}

export function verifyPreparedRelease({ dir, searchDir, release }) {
  const sourceCommit = process.env.GITHUB_SHA || release?.site?.sourceCommit || '';
  const target = siteConfig.DEPLOY_TARGET;
  if (release?.version !== 1 || release.target !== target) throw new Error('公開設定と成果物の配信先が一致しません');
  const site = verifyRelease(dir, release.site, { sourceCommit, base: siteConfig.SITE_BASE, requireIndex: siteConfig.SEARCH_BUNDLED });
  assertAdmission(site, target);
  if (release.mirror) {
    const mirror = verifyRelease(searchDir, release.mirror, { sourceCommit });
    assertAdmission(mirror, 'cloudflare-pages');
  }
  return release;
}

export async function deploySite({ dir, searchDir, release, mirrorOnly = false }) {
  const target = siteConfig.DEPLOY_TARGET;
  const cfg = loadDeployConfig();
  if (release) verifyPreparedRelease({ dir, searchDir, release });
  else if (target !== 'r2') release = prepareRelease({ dir, searchDir });
  // The compatibility mirror is an editor read model. Public HTML only
  // reads its own indexed generation, even when this mirror is ahead.
  if (mirrorOnly) {
    if (!release?.mirror) throw new Error('編集用の読みモデルがありません');
    deployCloudflarePages({ dir: searchDir, searchDir: null, siteProject: cfg.cloudflare?.searchProject ?? 'stl-search' });
    return;
  }
  if (target === 'cloudflare-pages') {
    deployCloudflarePages({
      dir,
      searchDir: release?.mirror ? searchDir : null,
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
