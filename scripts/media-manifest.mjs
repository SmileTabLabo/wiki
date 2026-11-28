/**
 * メディア台帳の生成（W-14）。
 * メディアリポジトリ（wiki-media-<16進1桁>）を走査し、.cache/media.json を作る。
 * 取得元: 環境変数 MEDIA_REPOS_DIR があればその配下のローカルリポジトリ、
 * なければ GitHub から clone / fetch する。
 * 各ファイルの初出コミット（jsDelivr の @commit 用）とサイズを記録する。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { siteConfig } from '../site.config.mjs';

const ROOT = process.cwd();
const CACHE_FILE = path.join(ROOT, '.cache/media.json');
const CLONE_DIR = path.join(ROOT, '.cache/media-repos');
const DIGITS = '0123456789abcdef'.split('');
const PATH_RE = /^([0-9a-f]{2})\/([0-9a-f]{64})\.([a-z0-9]{2,5})$/;

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024 });
}

function repoDir(digit, full) {
  const local = process.env.MEDIA_REPOS_DIR;
  if (local) return path.join(local, `wiki-media-${digit}`);
  const dir = path.join(CLONE_DIR, digit);
  if (fs.existsSync(path.join(dir, '.git'))) {
    try {
      git(dir, ['fetch', '--quiet', 'origin']);
      git(dir, ['reset', '--quiet', '--hard', 'origin/HEAD']);
    } catch {
      console.warn(`[media] fetch 失敗: ${full}`);
    }
  } else {
    fs.mkdirSync(CLONE_DIR, { recursive: true });
    try {
      git(CLONE_DIR, ['clone', '--quiet', `https://github.com/${full}.git`, digit]);
    } catch {
      return null; // リポジトリがまだ無い（U-1 のユーザー作業待ち）
    }
  }
  return dir;
}

function scanRepo(dir) {
  const head = git(dir, ['rev-parse', 'HEAD']).trim();
  // 初出コミット: 新しい順に走査し、上書きしていくことで最古が残る
  const firstAdd = new Map();
  const log = git(dir, ['log', '--diff-filter=A', '--format=@@@%H', '--name-only']);
  let current = '';
  for (const line of log.split('\n')) {
    if (line.startsWith('@@@')) current = line.slice(3).trim();
    else if (line.trim()) firstAdd.set(line.trim(), current);
  }
  const files = {};
  const tree = git(dir, ['ls-tree', '-r', '-l', 'HEAD']);
  for (const line of tree.split('\n')) {
    if (!line.trim()) continue;
    const m = /^\d+ blob [0-9a-f]+ +(\d+)\t(.+)$/.exec(line);
    if (!m) continue;
    files[m[2]] = { size: Number(m[1]), commit: firstAdd.get(m[2]) ?? head };
  }
  return { head, files };
}

function main() {
  let cache = { version: 1, repos: {}, byHash: {} };
  try {
    cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
  } catch {
    /* 初回 */
  }
  const repos = {};
  const byHash = {};
  for (const digit of DIGITS) {
    const full = `${siteConfig.MEDIA_REPO_PREFIX}${digit}`;
    const dir = repoDir(digit, full);
    if (!dir || !fs.existsSync(path.join(dir, '.git'))) {
      if (cache.repos?.[full]) {
        repos[full] = cache.repos[full];
        for (const [p, info] of Object.entries(cache.repos[full].files ?? {})) {
          const sha = PATH_RE.exec(p)?.[2];
          if (sha) byHash[sha] = { repo: full, path: p, commit: info.commit, size: info.size };
        }
      }
      continue;
    }
    let head = '';
    try {
      head = git(dir, ['rev-parse', 'HEAD']).trim();
    } catch {
      continue;
    }
    if (cache.repos?.[full]?.head === head) {
      repos[full] = cache.repos[full];
    } else {
      repos[full] = scanRepo(dir);
    }
    for (const [p, info] of Object.entries(repos[full].files ?? {})) {
      const m = PATH_RE.exec(p);
      if (!m) {
        console.warn(`[media] 命名規則に合わないファイルを無視: ${full}/${p}`);
        continue;
      }
      const [, first2, sha] = m;
      if (first2 !== sha.slice(0, 2) || sha[0] !== digit) {
        console.warn(`[media] 配置が一致しないファイルを無視: ${full}/${p}`);
        continue;
      }
      byHash[sha] = { repo: full, path: p, commit: info.commit, size: info.size };
    }
  }
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify({ version: 1, repos, byHash }));
  console.log(`[media] 台帳を生成: ${Object.keys(byHash).length} 件`);
}

main();
