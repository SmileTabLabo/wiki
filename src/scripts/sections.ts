// モバイルの節開閉（Minerva 方式、M-SEC-1〜3）。
// 当たり判定は見出しの包み .mw-heading 全体で、タップした要素がリンク（a）の中なら
// 開閉しない。矢印は見出しの後ろに挿入するアイコンだけの button で、CSS の order で
// 左端に表示し、閉=expand（下向き）/ 開=collapse（上向き）のアイコン入れ替えで示す。
// 畳むのは H2 の節が 2 つ以上あるページだけ。閉じた本文は hidden="until-found" にし、
// ページ内検索で見つかれば開く。URL ハッシュの対象を含む節は開いて 250ms 後に
// その要素へスクロールする（hashchange にも反応）。状態は保存しない。リードは畳まない。
// Infobox はリードの最初の段落の後へ移す（MobileFrontend と同じ扱い）。
// 640px 以上では包みを外して通常表示に戻す。
import { iconSvg } from '../lib/icons';

const MOBILE = '(max-width: 639px)'; // --min-width-breakpoint-tablet の手前
const ICON_SIZE = 16; // mf-icon--small 相当

export function initSections() {
  const article = document.querySelector('.article');
  if (!article) return;
  const mq = window.matchMedia(MOBILE);
  let active = false;
  let controller: AbortController | null = null;

  interface Section {
    /** 節の見出しの包み（.mw-heading） */
    container: HTMLElement;
    /** h2 要素 */
    heading: HTMLElement;
    body: HTMLDivElement;
    button: HTMLButtonElement;
    icon: HTMLElement;
  }
  let sections: Section[] = [];

  // 節の開始は、直接の h2 と、mw-heading で包まれた h2 の両方がある（C-6）
  function isSectionStart(el: Element): boolean {
    if (el.tagName === 'H2') return true;
    return el.classList.contains('mw-heading') && !!el.querySelector(':scope > h2');
  }
  function headingOf(el: Element): HTMLElement {
    return (el.tagName === 'H2' ? el : el.querySelector(':scope > h2')) as HTMLElement;
  }

  function moveInfoboxAfterLead() {
    const infobox = article!.querySelector('.infobox');
    if (!infobox) return;
    // リード（最初の節見出しより前）にある最初の段落の後へ移す
    for (const el of Array.from(article!.children)) {
      if (isSectionStart(el)) break;
      if (el.tagName === 'P') {
        el.after(infobox);
        return;
      }
    }
  }

  function setOpen(s: Section, open: boolean) {
    if (open) s.body.removeAttribute('hidden');
    else s.body.setAttribute('hidden', 'until-found');
    s.button.setAttribute('aria-expanded', String(open));
    s.icon.innerHTML = iconSvg(open ? 'collapse' : 'expand', ICON_SIZE);
  }
  function isOpen(s: Section): boolean {
    return !s.body.hasAttribute('hidden');
  }

  function setup() {
    if (active) return;
    active = true;
    moveInfoboxAfterLead();
    sections = [];
    // 節が 2 つ以上あるページだけ畳む（M-SEC-3）
    const starts = Array.from(article!.children).filter(isSectionStart);
    if (starts.length < 2) return;
    controller = new AbortController();
    const { signal } = controller;
    let current: Section | null = null;
    for (const el of Array.from(article!.children)) {
      if (isSectionStart(el)) {
        const container = el as HTMLElement;
        const heading = headingOf(container);
        const body = document.createElement('div');
        body.className = 'mw-section-body';
        body.id = `mw-section-body-${sections.length}`;
        container.after(body);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mw-section-toggle';
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', body.id);
        if (heading.id) button.setAttribute('aria-labelledby', heading.id);
        const icon = document.createElement('span');
        icon.className = 'mw-section-toggle-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = iconSvg('expand', ICON_SIZE);
        button.appendChild(icon);
        // DOM 上は見出しの後ろに入れ、表示位置は CSS の order:-1 で左端にする（M-SEC-2）
        heading.after(button);
        container.classList.add('mw-collapsible');
        current = { container, heading, body, button, icon };
        sections.push(current);
        const section = current;
        // 当たり判定は包み全体。リンクの上（節編集の鉛筆・見出し内リンク）では開閉しない
        container.addEventListener(
          'click',
          (ev) => {
            if ((ev.target as Element).closest('a')) return;
            setOpen(section, !isOpen(section));
          },
          { signal },
        );
        // ページ内検索で本文が見つかったら、その節を開く（hidden="until-found"）
        body.addEventListener('beforematch', () => setOpen(section, true), { signal });
      } else if (current) {
        current.body.appendChild(el);
      }
    }
    for (const s of sections) setOpen(s, false);
    openForHash();
  }

  function teardown() {
    if (!active) return;
    active = false;
    controller?.abort();
    controller = null;
    for (const s of sections) {
      // 包んだ中身を元の位置へ戻し、button を外す
      while (s.body.firstChild) s.body.before(s.body.firstChild);
      s.body.remove();
      s.button.remove();
      s.container.classList.remove('mw-collapsible');
    }
    sections = [];
  }

  function openForHash() {
    if (!active) return;
    const raw = location.hash.slice(1);
    if (!raw) return;
    let id = raw;
    try {
      id = decodeURIComponent(raw);
    } catch {
      /* そのまま使う */
    }
    const target = document.getElementById(id);
    if (!target) return;
    for (const s of sections) {
      if (s.container === target || s.container.contains(target) || s.body.contains(target)) {
        setOpen(s, true);
        window.setTimeout(() => target.scrollIntoView(), 250);
      }
    }
  }

  if (mq.matches) setup();
  mq.addEventListener('change', (e) => (e.matches ? setup() : teardown()));
  window.addEventListener('hashchange', openForHash);
}
