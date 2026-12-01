// レイアウト共通スクリプトの入口（W-12）。
// 条件付きで読み込むと Astro がインライン化する場合があるため、
// 1本にまとめて常に外部ファイルとして読み込む。
import { initSuggest } from './suggest';
import { initSections } from './sections';

/** メインメニューのドロワー（1120px 未満）。背景の幕のタップと Esc で閉じ、デスクトップ幅では通常表示に戻す */
function initMenuDrawer() {
  const toggle = document.getElementById('stl-menu-toggle') as HTMLButtonElement | null;
  const menu = document.getElementById('stl-main-menu');
  const mask = document.getElementById('stl-menu-mask');
  if (!toggle || !menu) return;
  const desktop = window.matchMedia('(min-width: 1120px)'); // --min-width-breakpoint-desktop
  const setOpen = (open: boolean) => {
    menu.classList.toggle('open', open);
    mask?.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'メインメニューを閉じる' : 'メインメニューを開く');
  };
  toggle.addEventListener('click', () => setOpen(!menu.classList.contains('open')));
  mask?.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('open')) {
      setOpen(false);
      toggle.focus();
    }
  });
  // デスクトップのドロップダウンは外側のクリックで閉じる（D-1b。幕は出さない）
  document.addEventListener('click', (e) => {
    if (!desktop.matches || !menu.classList.contains('open')) return;
    const t = e.target as HTMLElement;
    if (!menu.contains(t) && !toggle.contains(t)) setOpen(false);
  });
  menu.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) setOpen(false);
  });
  desktop.addEventListener('change', () => setOpen(false));
}

/** 目次の開閉ボタン（子を持つ H2）。畳む対象は li の class で持ち、状態は保存しない */
function initTocToggles() {
  document.querySelectorAll<HTMLButtonElement>('.toc-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const li = btn.closest('li');
      if (!li) return;
      const collapsed = li.classList.toggle('toc-collapsed');
      btn.setAttribute('aria-expanded', String(!collapsed));
    });
  });
}

/** 表示中の節に対応する目次リンクへ aria-current を付ける（サイドバーとドロップダウンの両方） */
function initTocCurrent() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.toc-list a[href^="#"]')]
    .filter((a) => a.getAttribute('href')!.length > 1);
  if (links.length === 0 || !('IntersectionObserver' in window)) return;
  const byId = new Map<string, HTMLAnchorElement[]>();
  for (const a of links) {
    const id = decodeURIComponent(a.getAttribute('href')!.slice(1));
    const list = byId.get(id) ?? [];
    list.push(a);
    byId.set(id, list);
  }
  const setCurrent = (id: string) => {
    for (const [key, list] of byId) {
      for (const a of list) {
        if (key === id) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      }
    }
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) setCurrent(e.target.id);
    },
    { rootMargin: '0px 0px -70% 0px' },
  );
  for (const id of byId.keys()) {
    const el = document.getElementById(id);
    if (el) observer.observe(el);
  }
}

/**
 * モバイルの検索ダイアログ（S-1）。開閉は URL のハッシュ `#/search` と連動し、
 * ブラウザの「戻る」で閉じる。開いたら入力欄へフォーカスし、閉じたら検索アイコンへ戻す。
 */
function initSearchToggle() {
  const toggle = document.getElementById('stl-search-toggle') as HTMLButtonElement | null;
  const form = document.getElementById('site-search-form');
  const input = document.getElementById('site-search-input') as HTMLInputElement | null;
  const closeBtn = document.getElementById('stl-search-close') as HTMLButtonElement | null;
  if (!toggle || !form) return;
  const isOpen = () => form.classList.contains('open');
  const openDialog = () => {
    if (isOpen()) return;
    form.classList.add('open');
    document.body.classList.add('stl-search-open');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', '検索を閉じる');
    input?.focus();
  };
  const closeDialog = () => {
    if (!isOpen()) return;
    form.classList.remove('open');
    document.body.classList.remove('stl-search-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', '検索を開く');
    toggle.focus();
  };
  // ハッシュが #/search の間だけ開く。それ以外のハッシュ（節へのリンクなど）では閉じる
  const mobile = window.matchMedia('(max-width: 639px)'); // ダイアログはモバイル幅だけ
  const syncFromHash = () => {
    if (location.hash === '#/search' && mobile.matches) openDialog();
    else closeDialog();
  };
  const requestClose = () => {
    // ハッシュを履歴に残したまま閉じると「戻る」の履歴が壊れるので、履歴を戻して閉じる
    if (location.hash === '#/search') history.back();
    else closeDialog();
  };
  toggle.addEventListener('click', () => {
    if (isOpen()) requestClose();
    else if (location.hash === '#/search') openDialog();
    else location.hash = '/search';
  });
  closeBtn?.addEventListener('click', requestClose);
  window.addEventListener('hashchange', syncFromHash);
  syncFromHash();
}

function init() {
  initSuggest();
  initMenuDrawer();
  initTocToggles();
  initTocCurrent();
  initSearchToggle();
  if (document.body.dataset.article === '1') initSections();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
