// 構造化検索の即時候補（W-12）。
// DOM は createElement と textContent だけで組み立てる（innerHTML は使わない）。
import { normalizeText, queryKeys } from '../lib/normalize.js';

type Entry = [string, string, string, string[], string[], string[], string, string[]?];

export function initSuggest() {
const input = document.getElementById('site-search-input') as HTMLInputElement | null;
const list = document.getElementById('search-suggestions') as HTMLUListElement | null;
const origin = document.querySelector('meta[name="stl-search-origin"]')?.getAttribute('content') ?? '';
const siteBase = document.querySelector('meta[name="stl-site-base"]')?.getAttribute('content') ?? '/';

if (input && list) {
  const shardCache = new Map<string, Promise<Entry[]>>();
  let hashPromise: Promise<string> | null = null;
  let seq = 0;
  let timer: number | undefined;

  function manifestHash(): Promise<string> {
    if (!hashPromise) {
      hashPromise = fetch(`${origin}/manifest.json`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (j && typeof j.hash === 'string' ? j.hash : ''))
        .catch(() => '');
    }
    return hashPromise;
  }

  function loadShard(shard: string): Promise<Entry[]> {
    let p = shardCache.get(shard);
    if (!p) {
      p = manifestHash()
        .then(async (h) => {
          const q = h ? `?h=${h}` : '';
          const getJson = (name: string) =>
            fetch(`${origin}/s/${encodeURIComponent(name)}${q}`).then((r) => (r.ok ? r.json() : null));
          const first = await getJson(`${shard}.json`);
          if (Array.isArray(first)) return first as Entry[];
          // 大きいシャードは {"split": N} + 分割ファイルの形（W-17）
          if (first && typeof first === 'object' && typeof (first as { split?: unknown }).split === 'number') {
            const parts = await Promise.all(
              Array.from({ length: (first as { split: number }).split }, (_, i) => getJson(`${shard}.${i}.json`)),
            );
            return parts.flatMap((part) => (Array.isArray(part) ? (part as Entry[]) : []));
          }
          return [] as Entry[];
        })
        .catch(() => [] as Entry[]);
      shardCache.set(shard, p);
    }
    return p;
  }

  function hide() {
    list!.classList.remove('open');
    list!.replaceChildren();
  }

  function show(entries: Entry[], words: string[]) {
    const hits = entries
      .filter((e) => {
        const fields = [e[1], e[0], e[2], ...e[3], ...e[4], ...(e[7] ?? [])];
        const normalized = fields.map((v) => normalizeText(v));
        // 空白で区切った語は、それぞれどこかの項目に含まれればよい（N-15）
        return words.every((w) => normalized.some((v) => v.includes(w)));
      })
      .slice(0, 8);
    list!.replaceChildren();
    for (const e of hits) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `${siteBase}${e[0]}/`;
      a.textContent = e[1];
      const meta = [e[6], e[2]].filter(Boolean).join(' / ');
      if (meta) {
        const span = document.createElement('span');
        span.className = 'sug-meta';
        span.textContent = ` ${meta}`;
        a.appendChild(span);
      }
      li.appendChild(a);
      list!.appendChild(li);
    }
    list!.classList.toggle('open', hits.length > 0);
  }

  input.addEventListener('input', () => {
    const mySeq = ++seq;
    window.clearTimeout(timer);
    const words = input.value
      .split(/\s+/)
      .map((w) => normalizeText(w))
      .filter((w) => w.length >= 2);
    if (!words.length) {
      hide();
      return;
    }
    timer = window.setTimeout(() => {
      // 問い合わせの各語のキーに対応するシャードを並列に取る（N-15）。
      // 3文字以上の語は3文字キーだけを使い、取得を小さくする（M-6）
      const keys = new Set<string>();
      for (const w of words) {
        for (const k of queryKeys(w)) keys.add(k);
      }
      Promise.all([...keys].map((k) => loadShard(k))).then((shards) => {
        if (mySeq !== seq) return; // 古い結果は捨てる
        const merged = new Map<string, Entry>();
        for (const entries of shards) {
          for (const e of entries) merged.set(e[0], e);
        }
        show([...merged.values()], words);
      });
    }, 150);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = input.value.trim();
      if (q) location.href = `${siteBase}search/?q=${encodeURIComponent(q)}`;
    }
  });

  document.addEventListener('click', (e) => {
    if (!list.contains(e.target as Node) && e.target !== input) list.classList.remove('open');
  });
}
}
