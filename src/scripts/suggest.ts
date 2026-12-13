// 構造化検索の即時候補（TypeaheadSearch、W-12）。
// APG Combobox パターン：矢印キーで候補を移動し、Enter で開く（選択が無ければ全文検索）、
// Esc で閉じる。候補の状態は aria-live でも読み上げる。
// DOM は createElement と textContent だけで組み立てる（innerHTML は使わない）。
import { normalizeText, queryKeys } from '../lib/normalize.js';
import { collectionLabel } from '../lib/collections.js';
import { shardOf } from '../lib/search-core.js';
import { iconSvg } from '../lib/icons';

type Entry = [string, string, string, string[], string[], string[], string, string[]?];

export function initSuggest() {
const input = document.getElementById('site-search-input') as HTMLInputElement | null;
const list = document.getElementById('search-suggestions') as HTMLUListElement | null;
const origin = document.querySelector('meta[name="stl-search-origin"]')?.getAttribute('content') ?? '';
const siteBase = document.querySelector('meta[name="stl-site-base"]')?.getAttribute('content') ?? '/';

if (input && list) {
  const shardCache = new Map<string, Promise<Entry[] | null>>();
  type Manifest = { hash: string; suggestKeyShards?: number };
  let manifestPromise: Promise<Manifest | null> | null = null;
  let seq = 0;
  let timer: number | undefined;
  let activeIndex = -1;
  let optionCount = 0;

  // 読み上げ専用の状態領域
  const live = document.createElement('span');
  live.className = 'stl-visually-hidden';
  live.setAttribute('aria-live', 'polite');
  input.parentElement?.appendChild(live);

  function loadManifest(): Promise<Manifest | null> {
    if (!manifestPromise) {
      manifestPromise = fetch(`${origin}/manifest.json`, { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (j && typeof j.hash === 'string' && j.hash ? j as Manifest : null))
        .catch(() => null)
        .then((manifest) => {
          if (!manifest) manifestPromise = null;
          return manifest;
        });
    }
    return manifestPromise;
  }

  function loadShard(shard: string): Promise<Entry[] | null> {
    let p = shardCache.get(shard);
    if (!p) {
      p = loadManifest()
        .then(async (manifest) => {
          if (!manifest) return null;
          const query = `?h=${encodeURIComponent(manifest.hash)}`;
          const get = (base: string) => fetch(`${origin}/${base}.json${query}`, { cache: 'no-cache' });
          const readArray = async (base: string, response: Response) => {
            if (!response.ok) throw new Error('Missing search shard');
            const head = await response.json();
            if (Array.isArray(head)) return head;
            if (!Number.isSafeInteger(head?.split) || head.split < 1) throw new Error('Invalid search shard');
            const rows = [];
            for (let start = 0; start < head.split; start += 6) {
              const parts = await Promise.all(Array.from({ length: Math.min(6, head.split - start) },
                async (_, i) => {
                  const part = await get(`${base}.${start + i}`);
                  if (!part.ok) throw new Error('Missing search part');
                  const data = await part.json();
                  if (!Array.isArray(data)) throw new Error('Invalid search part');
                  return data;
                }));
              for (const part of parts) rows.push(part);
            }
            return rows.flat();
          };
          const base = `s/${encodeURIComponent(shard)}`;
          const first = await get(base);
          if (first.status === 404 && manifest.suggestKeyShards) {
            const key = `k/${shardOf(shard, manifest.suggestKeyShards)}`;
            const keys = await readArray(key, await get(key));
            if (!keys.includes(shard)) return [];
          }
          return await readArray(base, first) as Entry[];
        })
        .catch(() => null);
      if (shardCache.size >= 64) shardCache.delete(shardCache.keys().next().value!);
      shardCache.set(shard, p);
      void p.then((entries) => {
        if (!entries && shardCache.get(shard) === p) {
          manifestPromise = null;
          shardCache.clear();
        }
      });
    }
    return p;
  }

  function setActive(index: number) {
    activeIndex = index;
    const options = list!.querySelectorAll('[role="option"]');
    options.forEach((el, i) => {
      el.setAttribute('aria-selected', String(i === index));
      if (i === index) input!.setAttribute('aria-activedescendant', el.id);
    });
    if (index < 0) input!.removeAttribute('aria-activedescendant');
  }

  function openList() {
    list!.classList.add('open');
    input!.setAttribute('aria-expanded', 'true');
  }

  function hide() {
    ++seq;
    window.clearTimeout(timer);
    live.textContent = '';
    list!.classList.remove('open');
    list!.replaceChildren();
    input!.setAttribute('aria-expanded', 'false');
    input!.removeAttribute('aria-activedescendant');
    activeIndex = -1;
    optionCount = 0;
  }

  function statusRow(text: string) {
    input!.removeAttribute('aria-activedescendant');
    list!.replaceChildren();
    const li = document.createElement('li');
    li.className = 'sug-status';
    li.textContent = text;
    list!.appendChild(li);
    openList();
    live.textContent = text;
    optionCount = 0;
    activeIndex = -1;
  }

  function show(entries: Entry[], words: string[], query: string) {
    const hits = entries
      .filter((e) => {
        const fields = [e[1], e[0], e[2], ...e[3], ...e[4], ...(e[7] ?? [])];
        const normalized = fields.map((v) => normalizeText(v));
        // 空白で区切った語は、それぞれどこかの項目に含まれればよい（N-15）
        return words.every((w) => normalized.some((v) => v.includes(w)));
      })
      .slice(0, 8);
    if (!hits.length) {
      statusRow('候補はありません');
      return;
    }
    list!.replaceChildren();
    hits.forEach((e, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = `sug-${i}`;
      li.setAttribute('aria-selected', 'false');
      const a = document.createElement('a');
      a.href = `${siteBase}${e[0]}/`;
      a.tabIndex = -1;
      // タイトルは全体を太字にし、入力と一致した部分だけ通常の太さにする（Codex SearchResultTitle。S3-2）
      const title = document.createElement('span');
      title.className = 'cdx-search-result-title';
      const q = query.trim();
      const idx = q ? e[1].toLowerCase().indexOf(q.toLowerCase()) : -1;
      if (idx >= 0) {
        title.appendChild(document.createTextNode(e[1].slice(0, idx)));
        const match = document.createElement('span');
        match.className = 'cdx-search-result-title__match';
        match.textContent = e[1].slice(idx, idx + q.length);
        title.appendChild(match);
        title.appendChild(document.createTextNode(e[1].slice(idx + q.length)));
      } else {
        title.textContent = e[1];
      }
      a.appendChild(title);
      const meta = [collectionLabel(e[6]), e[2]].filter(Boolean).join(' / ');
      if (meta) {
        const span = document.createElement('span');
        span.className = 'sug-meta';
        span.textContent = meta;
        a.appendChild(span);
      }
      li.appendChild(a);
      li.addEventListener('mouseenter', () => setActive(i));
      list!.appendChild(li);
    });
    // 末尾に全文検索への項目を置く
    const fullIndex = hits.length;
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.id = `sug-${fullIndex}`;
    li.setAttribute('aria-selected', 'false');
    li.className = 'sug-fulltext';
    const a = document.createElement('a');
    a.href = `${siteBase}search/?q=${encodeURIComponent(query)}`;
    a.tabIndex = -1;
    // 先頭に Codex の articleSearch アイコン（TypeaheadSearch の search-footer。S3-3）
    const iconSpan = document.createElement('span');
    iconSpan.className = 'sug-fulltext-icon';
    const svgDoc = new DOMParser().parseFromString(iconSvg('articleSearch', 20), 'image/svg+xml');
    iconSpan.appendChild(document.importNode(svgDoc.documentElement, true));
    a.appendChild(iconSpan);
    const label = document.createElement('span');
    // MediaWiki の searchsuggest-containing: 「〈q〉 を含むページを検索」（q は太字）
    const strong = document.createElement('strong');
    strong.textContent = query;
    label.appendChild(strong);
    label.appendChild(document.createTextNode(' を含むページを検索'));
    a.appendChild(label);
    li.appendChild(a);
    li.addEventListener('mouseenter', () => setActive(fullIndex));
    list!.appendChild(li);
    optionCount = fullIndex + 1;
    setActive(-1);
    openList();
    live.textContent = `候補 ${hits.length} 件`;
  }

  // 候補を選ばずにヘッダーのフォームを送ったとき、正規化した入力が
  // 名称・型番・別名・slug のどれかと完全一致するページが1件だけあれば
  // そのページへ直接移動する（MediaWiki の goResult、C-6章/S-5）。なければ全文検索へ。
  async function exactMatchUrl(query: string): Promise<string | null> {
    const words = query
      .split(/\s+/)
      .map((w) => normalizeText(w))
      .filter((w) => w.length >= 2);
    if (!words.length) return null;
    const keys = new Set<string>();
    for (const w of words) {
      for (const k of queryKeys(w)) keys.add(k);
    }
    const shards = await Promise.all([...keys].map((k) => loadShard(k)));
    if (shards.some((s) => s === null)) throw new Error('Incomplete suggestions');
    const merged = new Map<string, Entry>();
    for (const entries of shards) {
      for (const e of entries ?? []) merged.set(e[0], e);
    }
    const nq = normalizeText(query);
    const matches = [...merged.values()].filter((e) => {
      const fields = [e[1], e[2], ...e[3], e[0]];
      return fields.some((v) => v && normalizeText(v) === nq);
    });
    return matches.length === 1 ? `${siteBase}${matches[0][0]}/` : null;
  }

  input.form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const mySeq = ++seq;
    window.clearTimeout(timer);
    const q = input.value.trim();
    if (!q) {
      location.href = `${siteBase}search/?q=`;
      return;
    }
    void exactMatchUrl(q).then((url) => {
      if (mySeq === seq) location.href = url ?? `${siteBase}search/?q=${encodeURIComponent(q)}`;
    }).catch(() => {
      if (mySeq === seq) statusRow('候補を取得できませんでした。もう一度検索するか、ページを再読み込みしてください。');
    });
  });

  input.addEventListener('input', () => {
    const mySeq = ++seq;
    window.clearTimeout(timer);
    const raw = input.value;
    const words = raw
      .split(/\s+/)
      .map((w) => normalizeText(w))
      .filter((w) => w.length >= 2);
    if (!words.length) {
      hide();
      live.textContent = '';
      return;
    }
    statusRow('読み込み中…');
    timer = window.setTimeout(() => {
      // 問い合わせの各語のキーに対応するシャードを並列に取る（N-15）。
      // 3文字以上の語は3文字キーだけを使い、取得を小さくする（M-6）
      const keys = new Set<string>();
      for (const w of words) {
        for (const k of queryKeys(w)) keys.add(k);
      }
      Promise.all([...keys].map((k) => loadShard(k))).then((shards) => {
        if (mySeq !== seq) return; // 古い結果は捨てる
        if (shards.some((s) => s === null)) {
          statusRow('候補を取得できませんでした');
          return;
        }
        const merged = new Map<string, Entry>();
        for (const entries of shards) {
          for (const e of entries ?? []) merged.set(e[0], e);
        }
        show([...merged.values()], words, raw.trim());
      });
    }, 150);
  });

  input.addEventListener('keydown', (e) => {
    const open = list!.classList.contains('open');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!open || optionCount === 0) return;
      e.preventDefault();
      const next =
        e.key === 'ArrowDown'
          ? (activeIndex + 1) % optionCount
          : (activeIndex - 1 + optionCount) % optionCount;
      setActive(next);
    } else if (e.key === 'Enter') {
      if (open && activeIndex >= 0) {
        const opt = list!.querySelectorAll('[role="option"]')[activeIndex];
        const a = opt?.querySelector('a');
        if (a) {
          e.preventDefault();
          ++seq;
          location.href = a.href;
        }
      } else {
        // 選択が無ければ全文検索（フォーム送信に任せる場合もあるため、既定動作は妨げない）
        const q = input.value.trim();
        if (q && !input.form) {
          e.preventDefault();
          location.href = `${siteBase}search/?q=${encodeURIComponent(q)}`;
        }
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        hide();
      }
    }
  });

  document.addEventListener('click', (e) => {
    if (!list.contains(e.target as Node) && e.target !== input) hide();
  });

  // モバイルの検索ダイアログが閉じたら（ハッシュが #/search でなくなったら）候補も閉じる
  window.addEventListener('hashchange', () => {
    if (location.hash !== '#/search') hide();
  });
}
}
