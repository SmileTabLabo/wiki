/**
 * デプロイの CLI 入口（W-23 / N-18）。
 * 直接実行の判定（import.meta.url の比較）に頼らず、このファイル自体を
 * node で実行することだけを入口とする。
 *   node scripts/deploy/cli.mjs --dir dist --search-dir out/search
 */
import path from 'node:path';
import { deploySite } from './index.mjs';

const args = process.argv.slice(2);
const val = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

deploySite({
  dir: path.resolve(process.cwd(), val('--dir', 'dist')),
  searchDir: path.resolve(process.cwd(), val('--search-dir', 'out/search')),
}).catch((e) => {
  console.error(`[deploy] 失敗: ${e.message}`);
  process.exit(1);
});
