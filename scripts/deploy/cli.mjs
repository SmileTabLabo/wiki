/**
 * デプロイの CLI 入口（W-23 / N-18）。
 * 直接実行の判定（import.meta.url の比較）に頼らず、このファイル自体を
 * node で実行することだけを入口とする。
 *   node scripts/deploy/cli.mjs --dir dist --search-dir out/search
 */
import fs from 'node:fs';
import path from 'node:path';
import { deploySite, prepareRelease, verifyPreparedRelease } from './index.mjs';

const args = process.argv.slice(2);
const val = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const opts = {
  dir: path.resolve(process.cwd(), val('--dir', 'dist')),
  searchDir: path.resolve(process.cwd(), val('--search-dir', 'out/search')),
};
const file = val('--manifest', 'release-manifest.json');
try {
  if (args.includes('--prepare-only')) {
    const release = prepareRelease(opts);
    fs.writeFileSync(file, JSON.stringify(release, null, 2) + '\n');
    console.log(`[release] ${release.site.files} files, ${release.site.bytes} bytes`);
  } else if (args.includes('--verify-only')) {
    verifyPreparedRelease({ ...opts, release: JSON.parse(fs.readFileSync(file, 'utf-8')) });
    console.log('[release] アップロード前の版・ハッシュ・上限検証に成功');
  } else {
    const release = args.includes('--manifest') ? JSON.parse(fs.readFileSync(file, 'utf-8')) : undefined;
    await deploySite({ ...opts, release, mirrorOnly: args.includes('--mirror-only') });
  }
} catch (e) {
  console.error(`[deploy] 失敗: ${e.message}`);
  process.exitCode = 1;
}
