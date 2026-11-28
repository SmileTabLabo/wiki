/**
 * slug・パス・名前空間の検証（W-03）。
 * slug は全コレクションを通じて一意で、予約語と衝突してはならない。
 * このモジュールは依存のない純粋な ESM とし、scripts からも使う。
 */

/** slug の形式: 小文字英数字とハイフン（先頭・末尾・連続ハイフン不可） */
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_MAX_LENGTH = 64;

/** 固定ルートや配信の仕組みと衝突する予約語 */
export const RESERVED_SLUGS = [
  'admin', 'api', 'category', 'project', 'recent', 'search', 'm', 'p', 'all',
  '_astro', 'images', '404', 'index', 'manifest', 'assets',
];
const RESERVED = new Set(RESERVED_SLUGS);

export function isValidSlug(slug) {
  return (
    typeof slug === 'string' &&
    slug.length > 0 &&
    slug.length <= SLUG_MAX_LENGTH &&
    SLUG_RE.test(slug)
  );
}

export function isReservedSlug(slug) {
  return RESERVED.has(slug);
}

/**
 * slug を検証し、問題があれば理由の文字列を返す（問題なければ null）。
 * @param {unknown} slug
 * @returns {string|null}
 */
export function slugProblem(slug) {
  if (typeof slug !== 'string' || slug === '') return 'slug が空です';
  if (slug.length > SLUG_MAX_LENGTH) return `slug が ${SLUG_MAX_LENGTH} 文字を超えています`;
  if (!SLUG_RE.test(slug)) return `slug の形式が不正です（小文字英数字とハイフンのみ）: ${slug}`;
  if (RESERVED.has(slug)) return `予約語のため使えません: ${slug}`;
  return null;
}

/**
 * ファイル名の検証。NFC 正規化と一致すること、非 ASCII でないこと。
 * @returns {string|null} 問題があれば理由、なければ null
 */
export function filenameProblem(filename) {
  if (typeof filename !== 'string' || filename === '') return 'ファイル名が空です';
  if (/[^\x00-\x7F]/.test(filename)) return `ファイル名に非 ASCII 文字が含まれています: ${filename}`;
  if (filename.normalize('NFC') !== filename) return `ファイル名が NFC ではありません: ${filename}`;
  if (filename.includes('/') || filename.includes('\\')) return `ファイル名にパス区切りが含まれています: ${filename}`;
  return null;
}

/**
 * 表示用文字列から Unicode の Cf カテゴリ（双方向制御文字・ゼロ幅文字など）を除く。
 * @param {unknown} value
 * @returns {string}
 */
export function cleanText(value) {
  return String(value ?? '').replace(/\p{Cf}/gu, '');
}
