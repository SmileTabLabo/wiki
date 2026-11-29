// レイアウト共通スクリプトの入口（W-12）。
// 条件付きで読み込むと Astro がインライン化する場合があるため、
// 1本にまとめて常に外部ファイルとして読み込む。
import { initSuggest } from './suggest';
import { initSections } from './sections';

/** メインメニューのドロワー（1120px 未満）。Esc で閉じ、デスクトップ幅では通常表示に戻す */
function initMenuDrawer() {
  const toggle = document.getElementById('stl-menu-toggle') as HTMLButtonElement | null;
  const menu = document.getElementById('stl-main-menu');
  if (!toggle || !menu) return;
  const desktop = window.matchMedia('(min-width: 1120px)'); // --min-width-breakpoint-desktop
  const setOpen = (open: boolean) => {
    menu.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'メインメニューを閉じる' : 'メインメニューを開く');
  };
  toggle.addEventListener('click', () => setOpen(!menu.classList.contains('open')));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('open')) {
      setOpen(false);
      toggle.focus();
    }
  });
  menu.addEventListener('click', (e) => {
    if (!desktop.matches && (e.target as HTMLElement).closest('a')) setOpen(false);
  });
  desktop.addEventListener('change', () => setOpen(false));
}

function init() {
  initSuggest();
  initMenuDrawer();
  if (document.body.dataset.article === '1') initSections();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
