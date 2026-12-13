/**
 * メディア解決の純粋ロジック（W-14）。src/lib/media.ts（描画側）と
 * scripts/build.mjs（指紋側）で共有し、解決結果が食い違わないようにする。
 * 台帳（data/files.yaml）の項目検証もここで行う（N-10）。
 */

export const MEDIA_EXTS = ['webp', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'pdf', 'zip', '7z', 'txt', 'bin', 'img'];
export const JSDELIVR_MAX = 20 * 1024 * 1024;
const SHA_RE = /^[0-9a-f]{64}$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;

/**
 * 台帳の1項目を検証する。不正なら理由を返し、正しければ正規化した項目を返す。
 * - repo は組織（org）配下でなければならない
 * - raw の ref は40桁のコミット SHA でなければならない（ブランチ指定は差し替え可能なため不可）
 */
export function validateLedgerEntry(e, org) {
  if (!e || typeof e !== 'object') return { error: '項目がオブジェクトではありません' };
  const sha = String(e.sha256 ?? '').toLowerCase();
  if (!SHA_RE.test(sha)) return { error: `sha256 が不正です: ${e.sha256}` };
  const ext = String(e.ext ?? '').toLowerCase();
  if (!MEDIA_EXTS.includes(ext)) return { error: `拡張子が許可されていません: ${ext}` };
  if (e.location !== 'r2' && e.location !== 'raw') return { error: `location が不正です: ${e.location}` };
  const entry = {
    sha256: sha,
    ext,
    size: typeof e.size === 'number' ? e.size : undefined,
    name: e.name != null ? String(e.name) : undefined,
    location: e.location,
    key: e.key != null ? String(e.key) : undefined,
  };
  if (entry.location === 'r2') {
    if (!entry.key) return { error: 'r2 の項目に key がありません' };
  } else {
    if (!e.repo || typeof e.repo !== 'string') return { error: 'raw の項目に repo がありません' };
    if (!e.repo.startsWith(`${org}/`)) return { error: `repo が組織 ${org} の配下ではありません: ${e.repo}` };
    if (!e.ref || !COMMIT_RE.test(String(e.ref))) return { error: `raw の ref はコミット SHA（40桁）でなければなりません: ${e.ref}` };
    if (!entry.key) return { error: 'raw の項目に key（パス）がありません' };
    entry.repo = e.repo;
    entry.ref = String(e.ref);
  }
  return { entry };
}

/**
 * 論理パス /m/<sha256>.<ext> を配信 URL へ解決する。解決できなければ null。
 * 順序: 台帳 r2 → 台帳 raw → メディアリポジトリ台帳（jsDelivr、20MB 以下）。
 * @param {string} sha
 * @param {{ ext?: string, ledger?: Map<string, object>, manifest?: { byHash?: Record<string, {repo: string, path: string, commit: string, size: number, bundledUrl?: string}> } | null, r2Base?: string }} ctx
 */
export function resolveMediaUrl(sha, { ext, ledger, manifest, r2Base } = {}) {
  const entry = ledger?.get(sha);
  if (entry) {
    if (ext && entry.ext !== ext) return null;
    if (entry.location === 'r2') {
      if (!r2Base || !entry.key) return null;
      return `${r2Base.replace(/\/$/, '')}/${entry.key}`;
    }
    if (entry.location === 'raw' && entry.repo && entry.key && entry.ref) {
      return `https://raw.githubusercontent.com/${entry.repo}/${entry.ref}/${entry.key}`;
    }
  }
  const m = manifest?.byHash?.[sha];
  if (m && typeof m.size === 'number' && m.size <= JSDELIVR_MAX && COMMIT_RE.test(String(m.commit ?? ''))) {
    if (ext && !m.path.endsWith('.' + ext)) return null;
    if (m.bundledUrl) return m.bundledUrl;
    return `https://cdn.jsdelivr.net/gh/${m.repo}@${m.commit}/${m.path}`;
  }
  return null;
}
