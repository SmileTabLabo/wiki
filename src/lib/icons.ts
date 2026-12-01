/**
 * Codex アイコン（@wikimedia/codex-icons、MIT License）のパスデータ。
 * 出典とライセンスの一覧は public/icons/ICONS.md。
 * パッケージ自体は読み込まず、使うアイコンだけをここに保持する（EDITOR_SPEC 12章の方針）。
 */
const PATHS: Record<string, string> = {
  info: '<path d="M11 13h1v2H8v-2h1v-2H8V9h3zm0-6H9V5h2z"/><path d="M10 1a9 9 0 110 18 9 9 0 010-18m0 2a7 7 0 100 14 7 7 0 000-14"/>',
  alert: '<path d="M19.765 16.059 18 19H2L.235 16.059l8-15h3.53zM9 14v2h2v-2zm0-8v6h2V6z"/>',
  error: '<path d="M19 6.4v7.199L13.6 19H6.4L1 13.599v-7.2L6.4 1h7.2zM9 14v2h2v-2zm0-9v7h2V5z"/>',
  success: '<path d="M10 1a9 9 0 110 18 9 9 0 010-18M8.823 11.118 6.8 9.6l-1.2 1.6 2.8 2.1 1.381-.175 4.624-5.781-1.561-1.25z"/>',
  menu: '<path d="M18 16H2v-2h16zm0-5H2V9h16zm0-5H2V4h16z"/>',
  edit: '<path d="m15.765 7.875-8.483 8.484a1 1 0 0 1-.253.184l-4.214 2.15-1.357-1.33L3.58 13.12q.073-.145.188-.26l8.48-8.48zm3.534-3.532-2.12 2.118-3.517-3.496 2.13-2.13z"/>',
  expand: '<path d="m16.707 8.017-6 5.983H9.293l-6-5.983 1.414-1.414L10 11.896l5.293-5.293z"/>',
  collapse: '<path d="m16.707 12.003-1.414 1.414L10 8.124l-5.293 5.293-1.414-1.414 6-6h1.414z"/>',
};

/** 装飾アイコンのインライン SVG（20x20、currentColor） */
export function iconSvg(name: keyof typeof PATHS, size = 20): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><g fill="currentColor">${PATHS[name]}</g></svg>`;
}
