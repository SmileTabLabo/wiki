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
    heading: HTMLElement;
    body: HTMLDivElement;
    button: HTMLButtonElement | null;
  }
  let sections: Section[] = [];

  function moveInfoboxAfterLead() {
    const infobox = article!.querySelector('.infobox');
    if (!infobox) return;
    // リード（最初の h2 より前）にある最初の段落の後へ移す
    for (const el of Array.from(article!.children)) {
      if (el.tagName === 'H2') break;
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
      if (el.tagName === 'H2') {
        const body = document.createElement('div');
        body.className = 'mw-section-body';
        body.id = `mw-section-body-${sections.length}`;
        el.after(body);
        const heading = el as HTMLElement;
        heading.classList.add('mw-section-heading');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mw-section-toggle';
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', body.id);
        // 節の編集リンクは button の中に入れず、後ろへ分ける（対話要素の入れ子を避ける）
        const editSpan = heading.querySelector('.stl-section-edit');
        if (editSpan) editSpan.remove();
        while (heading.firstChild) button.appendChild(heading.firstChild);
        heading.appendChild(button);
        if (editSpan) heading.appendChild(editSpan);
        current = { heading, body, button };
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
      if (s.heading === target || s.body.contains(target)) {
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
