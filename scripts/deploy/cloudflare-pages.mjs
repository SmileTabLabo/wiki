import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export function checkStaticBudget(root, { maxFiles = 20_000, maxBytes = 25 * 1024 * 1024 } = {}) {
  const stack = [root];
  let files = 0;
  while (stack.length) {
    const dir = stack.pop();
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { stack.push(p); continue; }
      if (!e.isFile()) throw new Error(`公開対象は通常ファイルに限ります: ${p}`);
      if (++files > maxFiles) throw new Error(`公開を止めました: ファイル数が ${maxFiles} を超えています (${root})`);
      if (fs.statSync(p).size > maxBytes) throw new Error(`公開を止めました: 1ファイルの上限を超えています (${p})`);
    }
  }
  return files;
}

/** Cloudflare Pages への直接アップロード（W-23）。_headers / _redirects は dist 内のものをそのまま使う */
export function deployCloudflarePages({ dir, searchDir, siteProject, searchProject }) {
  checkStaticBudget(dir);
  if (searchDir && searchProject) checkStaticBudget(searchDir);
  const wrangler = path.join(process.cwd(), 'node_modules/.bin/wrangler');
  const run = (targetDir, project) => {
    execFileSync(wrangler, ['pages', 'deploy', targetDir, '--project-name', project], {
      cwd: process.cwd(),
      stdio: 'inherit',
    });
  };
  // 旧検索URLは編集側との互換用。公開の検索は dir の中の同じ版を参照する。
  if (searchDir && searchProject) run(searchDir, searchProject);
  run(dir, siteProject);
}
