// モバイルの節開閉（Minerva 風、W-12）。
// 状態は保存しない。URL ハッシュの対象を含む節だけを開く。
function initSections() {
  if (!window.matchMedia('(max-width: 719px)').matches) return;
  const article = document.querySelector('.article');
  if (!article) return;

  interface Section {
    heading: HTMLElement;
    body: HTMLDivElement;
  }
  const sections: Section[] = [];
  let current: Section | null = null;

  for (const el of Array.from(article.children)) {
    if (el.tagName === 'H2') {
      const body = document.createElement('div');
      body.className = 'mw-section-body';
      el.after(body);
      (el as HTMLElement).classList.add('mw-section-heading');
      current = { heading: el as HTMLElement, body };
      sections.push(current);
      const section = current;
      el.addEventListener('click', () => {
        const nowHidden = section.body.classList.toggle('hidden');
        section.heading.classList.toggle('open', !nowHidden);
      });
    } else if (current) {
      current.body.appendChild(el);
    }
  }

  function openForHash() {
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
      }
    }
  }

  for (const s of sections) {
    s.body.classList.add('hidden');
    s.heading.classList.remove('open');
  }
  openForHash();
  window.addEventListener('hashchange', openForHash);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSections);
} else {
  initSections();
}
