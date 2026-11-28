/**
 * 規模計測（W-25）。合成コンテンツで全ビルドと差分ビルドの時間と
 * ファイル数を測り、制限の80%警告を出す。
 *
 *   node scripts/measure.mjs [--scales 1000,10000] [--report measurements-report.md]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const val = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const SCALES = val('--scales', '1000').split(',').map(Number);
const REPORT = val('--report', '');
const FILE_LIMIT = Number(process.env.FILE_LIMIT ?? 20000);
const ROOT = process.cwd();

function countFiles(dir) {
  let n = 0;
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else n++;
    }
  };
  walk(dir);
  return n;
}

function runTimed(cmdArgs, env) {
  const t = Date.now();
  execFileSync(process.execPath, cmdArgs, { cwd: ROOT, env, stdio: 'pipe', maxBuffer: 512 * 1024 * 1024 });
  return Date.now() - t;
}

const rows = [];
for (const scale of SCALES) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `stl-measure-${scale}-`));
  const fx = path.join(tmp, 'fixtures');
  execFileSync(process.execPath, ['scripts/gen-fixtures.mjs', '--pages', String(scale), '--images', String(Math.floor(scale / 10)), '--out', fx], {
    cwd: ROOT,
    stdio: 'pipe',
  });
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const env = {
    ...process.env,
    CONTENT_DIR: path.join(fx, 'content'),
    DATA_DIR: dataDir,
    STL_DIST_DIR: path.join(tmp, 'dist'),
    STL_CACHE_DIR: path.join(tmp, 'cache'),
    STL_SEARCH_OUT: path.join(tmp, 'search'),
    STL_MEDIA_MANIFEST: path.join(fx, 'media-manifest.json'),
  };
  const fullMs = runTimed(['scripts/build.mjs', '--skip-media'], env);
  const distFiles = countFiles(path.join(tmp, 'dist'));
  const searchFiles = countFiles(path.join(tmp, 'search'));
  // 1ページ書き換えて差分ビルド
  const onePage = path.join(fx, 'content/device/device-0.md');
  fs.appendFileSync(onePage, '\n追記。\n');
  const diffMs = runTimed(['scripts/build.mjs', '--skip-media'], env);
  const warn = distFiles > FILE_LIMIT * 0.8 ? ` ⚠ 上限の80%超過` : '';
  rows.push({ scale, fullMs, diffMs, distFiles, searchFiles, warn });
  console.log(
    `[measure] ${scale} ページ: 全ビルド ${(fullMs / 1000).toFixed(1)}s、差分 ${(diffMs / 1000).toFixed(1)}s、dist ${distFiles} ファイル、検索 ${searchFiles} ファイル${warn}`,
  );
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (REPORT) {
  const lines = [
    `# 計測結果（${new Date().toISOString()}）`,
    '',
    '| ページ数 | 全ビルド | 差分（1ページ変更） | dist ファイル数 | 検索ファイル数 |',
    '|---:|---:|---:|---:|---:|',
    ...rows.map(
      (r) => `| ${r.scale} | ${(r.fullMs / 1000).toFixed(1)}s | ${(r.diffMs / 1000).toFixed(1)}s | ${r.distFiles} | ${r.searchFiles} |`,
    ),
    '',
  ];
  fs.writeFileSync(path.join(ROOT, REPORT), lines.join('\n'));
  console.log(`[measure] レポートを書きました: ${REPORT}`);
}
