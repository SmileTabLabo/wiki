// モバイルの節開閉（Minerva 方式、W-12）。
// 見出しの中身を button にし、aria-expanded / aria-controls で状態を示す（APG）。
// Infobox はリードの最初の段落の後へ移す（MobileFrontend と同じ扱い）。
// 状態は保存しない。URL ハッシュの対象を含む節だけを開く。
// 640px 以上では包みを外して通常表示に戻す。
const MOBILE = '(max-width: 639px)'; // --min-width-breakpoint-tablet の手前

export function initSections() {
  const article = document.querySelector('.article');
  if (!article) return;
  const mq = window.matchMedia(MOBILE);
  let active = false;

  interface Section {
    /** 節の見出し要素（h2 そのもの、または mw-heading の包み div） */
    container: HTMLElement;
    /** h2 要素（mw-section-heading の class と開閉ボタンを付ける） */
    heading: HTMLElement;
    body: HTMLDivElement;
    button: HTMLButtonElement | null;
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

  function setup() {
    if (active) return;
    active = true;
    moveInfoboxAfterLead();
    sections = [];
    let current: Section | null = null;
    for (const el of Array.from(article!.children)) {
      if (isSectionStart(el)) {
        const container = el as HTMLElement;
        const body = document.createElement('div');
        body.className = 'mw-section-body';
        body.id = `mw-section-body-${sections.length}`;
        container.after(body);
        const heading = headingOf(container);
        heading.classList.add('mw-section-heading');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mw-section-toggle';
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', body.id);
        // 節の編集リンク（mw-editsection）は見出し要素の外（包み div 内の h2 の直後）に
        // あるため、button へ移すのは h2 の中身だけでよい（対話要素の入れ子にならない）
        while (heading.firstChild) button.appendChild(heading.firstChild);
        heading.appendChild(button);
        current = { container, heading, body, button };
        sections.push(current);
        const section = current;
        button.addEventListener('click', () => {
          const nowHidden = section.body.classList.toggle('hidden');
          section.heading.classList.toggle('open', !nowHidden);
          section.button?.setAttribute('aria-expanded', String(!nowHidden));
        });
      } else if (current) {
        current.body.appendChild(el);
      }
    }
    for (const s of sections) {
      s.body.classList.add('hidden');
      s.heading.classList.remove('open');
      s.button?.setAttribute('aria-expanded', 'false');
    }
    openForHash();
  }

  function teardown() {
    if (!active) return;
    active = false;
    for (const s of sections) {
      // 包んだ中身を元の位置へ戻し、button をほどく
      while (s.body.firstChild) s.body.before(s.body.firstChild);
      s.body.remove();
      if (s.button) {
        while (s.button.firstChild) s.heading.insertBefore(s.button.firstChild, s.button);
        s.button.remove();
      }
      s.heading.classList.remove('mw-section-heading', 'open');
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
        s.body.classList.remove('hidden');
        s.heading.classList.add('open');
        s.button?.setAttribute('aria-expanded', 'true');
      }
    }
  }

  if (mq.matches) setup();
  mq.addEventListener('change', (e) => (e.matches ? setup() : teardown()));
  window.addEventListener('hashchange', openForHash);
}
