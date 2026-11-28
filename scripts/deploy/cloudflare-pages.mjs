import { execFileSync } from 'node:child_process';
import path from 'node:path';

/** Cloudflare Pages への直接アップロード（W-23）。_headers / _redirects は dist 内のものをそのまま使う */
export function deployCloudflarePages({ dir, searchDir, siteProject, searchProject }) {
  const wrangler = path.join(process.cwd(), 'node_modules/.bin/wrangler');
  const run = (targetDir, project) => {
    execFileSync(wrangler, ['pages', 'deploy', targetDir, '--project-name', project], {
      cwd: process.cwd(),
      stdio: 'inherit',
    });
  };
  run(dir, siteProject);
  if (searchDir && searchProject) run(searchDir, searchProject);
}
