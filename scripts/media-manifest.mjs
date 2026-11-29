/**
 * メディア台帳の生成（W-14）。
 * メディアリポジトリ（wiki-media-<16進1桁>）を走査し、.cache/media.json を作る。
 * 取得は `git clone --filter=blob:none --no-checkout`（作業ツリーを持たない、N-8）。
 * サイズは GitHub API の git/trees（1リポジトリ1回）から得る。
 * blob:none クローンに対して `git ls-tree -l` を使うと blob の遅延取得が
 * 走りキャッシュが際限なく太るため、リモート取得では API が使えない
 * 場合は失敗させる（M-5）。ls-tree へのフォールバックは、blob を全部
 * 持つローカルリポジトリ（MEDIA_REPOS_DIR）の場合だけに限る。
 * クローン置き場は .cache の外（.media-repos）にし、Actions のキャッシュ
 * 対象に含めない（M-5）。環境変数 STL_MEDIA_CLONE_DIR で変更できる。
 * 取得元: 環境変数 MEDIA_REPOS_DIR があればその配下のローカルリポジトリ。
 * リポジトリ自体が無い（U-1 未実施）のは失敗ではない。リポジトリが存在しても
 * コミットが 1 件も無い（作りたての空リポジトリ）場合も、メディアがまだ無い
 * だけなので失敗にしない。存在するリポジトリの走査に失敗した場合は、
 * CI では終了コード 1 で失敗させる（B-11）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { siteConfig } from '../site.config.mjs';

const ROOT = process.cwd();
const CACHE_DIR = path.resolve(ROOT, process.env.STL_CACHE_DIR ?? '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'media.json');
const CLONE_DIR = path.resolve(ROOT, process.env.STL_MEDIA_CLONE_DIR ?? '.media-repos');
const DIGITS = '0123456789abcdef'.split('');
const PATH_RE = /^([0-9a-f]{2})\/([0-9a-f]{64})\.([a-z0-9]{2,5})$/;
const IS_CI = !!process.env.CI;

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024 });
}

/** git を実行し、失敗したら null を返す */
function tryGit(cwd, args) {
  try {
    return git(cwd, args).trim();
  } catch {
    return null;
  }
}

/**
 * リポジトリを用意し { dir, head, local } を返す。リポジトリが無ければ null。
 * 空リポジトリ（コミット 0 件）は head: null で返し、呼び出し側が
 * 「メディア無し」として扱う。
 */
function repoDir(digit, full) {
  const local = process.env.MEDIA_REPOS_DIR;
  if (local) {
    const dir = path.join(local, `wiki-media-${digit}`);
    if (!fs.existsSync(path.join(dir, '.git'))) return null;
    return { dir, head: tryGit(dir, ['rev-parse', 'HEAD']), local: true };
  }
  const dir = path.join(CLONE_DIR, digit);
  if (fs.existsSync(path.join(dir, '.git'))) {
    git(dir, ['fetch', '--quiet', 'origin']);
    let head = tryGit(dir, ['rev-parse', 'origin/HEAD']);
    if (head === null) {
      // 空のうちに作ったクローンは origin/HEAD が未設定で fetch でも直らない
      tryGit(dir, ['remote', 'set-head', 'origin', '--auto']);
      head = tryGit(dir, ['rev-parse', 'origin/HEAD']);
    }
    return { dir, head, local: false };
  }
  fs.mkdirSync(CLONE_DIR, { recursive: true });
  try {
    git(CLONE_DIR, ['clone', '--quiet', '--filter=blob:none', '--no-checkout', `https://github.com/${full}.git`, digit]);
  } catch {
    return null; // リポジトリがまだ無い（U-1 のユーザー作業待ち）
  }
  return { dir, head: tryGit(dir, ['rev-parse', 'HEAD']), local: false };
}

/** サイズ表（パス → バイト数）を GitHub API の tree から得る。失敗時は null */
async function sizesFromApi(full, head) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) return null;
  const res = await fetch(`https://api.github.com/repos/${full}/git/trees/${head}?recursive=1`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'stl-wiki-media-manifest',
    },
  });
  if (!res.ok) return null;
  const json = await res.json();
  if (json.truncated) return null;
  const sizes = {};
  for (const item of json.tree ?? []) {
    if (item.type === 'blob') sizes[item.path] = item.size;
  }
  return sizes;
}

function scanRepo(dir, head, sizes, local = false) {
  // 初出コミット: 新しい順に走査し、上書きしていくことで最古が残る
  const firstAdd = new Map();
  const log = git(dir, ['log', '--no-renames', '--diff-filter=A', '--format=@@@%H', '--name-only', head]);
  let current = '';
  for (const line of log.split('\n')) {
    if (line.startsWith('@@@')) current = line.slice(3).trim();
    else if (line.trim()) firstAdd.set(line.trim(), current);
  }
  const files = {};
  if (sizes) {
    for (const [p, size] of Object.entries(sizes)) {
      files[p] = { size, commit: firstAdd.get(p) ?? head };
    }
  } else if (local) {
    // ローカルリポジトリは blob を全部持つため遅延取得は起きない
    const tree = git(dir, ['ls-tree', '-r', '-l', head]);
    for (const line of tree.split('\n')) {
      if (!line.trim()) continue;
      const m = /^\d+ blob [0-9a-f]+ +(\d+)\t(.+)$/.exec(line);
      if (!m) continue;
      files[m[2]] = { size: Number(m[1]), commit: firstAdd.get(m[2]) ?? head };
    }
  } else {
    // blob:none クローンで ls-tree すると blob の遅延取得が走る（M-5）
    throw new Error('サイズ取得に GitHub API を使えませんでした（GITHUB_TOKEN / GH_TOKEN が必要）');
  }
  return { head, files };
}

async function main() {
  let cache = { version: 1, repos: {}, byHash: {} };
  try {
    cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
  } catch {
    /* 初回 */
  }
  const repos = {};
  const byHash = {};
  const failures = [];
  for (const digit of DIGITS) {
    const full = `${siteConfig.MEDIA_REPO_PREFIX}${digit}`;
    let prepared = null;
    try {
      prepared = repoDir(digit, full);
    } catch (e) {
      failures.push(`${full}: 取得に失敗: ${e.message}`);
    }
    if (!prepared) {
      // リポジトリが無い場合は前回の台帳を温存する
      if (cache.repos?.[full]) repos[full] = cache.repos[full];
      continue;
    }
    try {
      if (prepared.head === null) {
        repos[full] = { head: null, files: {} }; // 空リポジトリ＝メディア無し
      } else if (cache.repos?.[full]?.head === prepared.head) {
        repos[full] = cache.repos[full];
      } else {
        const sizes = await sizesFromApi(full, prepared.head);
        repos[full] = scanRepo(prepared.dir, prepared.head, sizes, prepared.local);
      }
    } catch (e) {
      failures.push(`${full}: 走査に失敗: ${e.message}`);
      if (cache.repos?.[full]) repos[full] = cache.repos[full];
    }
  }
  for (const [full, repo] of Object.entries(repos)) {
    const digit = full.slice(-1);
    for (const [p, info] of Object.entries(repo.files ?? {})) {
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
  if (failures.length) {
    for (const f of failures) console.error(`[media] ${f}`);
    // 前回の台帳で代替できない失敗は、台帳が壊れたまま配信されるのを防ぐため失敗にする
    const unrecovered = failures.filter((f) => !cache.repos?.[f.split(':')[0]]);
    if (IS_CI || unrecovered.length) {
      console.error('[media] 台帳の生成に失敗しました');
      process.exit(1);
    }
    console.warn('[media] 一部のリポジトリで失敗しましたが、前回の台帳で続行します');
  }
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify({ version: 1, repos, byHash }));
  console.log(`[media] 台帳を生成: ${Object.keys(byHash).length} 件`);
}

main().catch((e) => {
  console.error(`[media] 失敗: ${e.message}`);
  process.exit(1);
});
