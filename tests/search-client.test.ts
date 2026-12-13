import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { shardOf } from '../src/lib/search-core.js';

// 実際のビルダーで索引を用意。ブラウザの DOM と fetch だけを置き換える。
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-client-'));
const out = path.join(base, 'search');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(out, name), 'utf8'));
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeAll(() => {
  const content = path.join(base, 'content/device');
  fs.mkdirSync(content, { recursive: true });
  for (let i = 0; i < 51; i++) {
    // arm 上位2件に入らない unit-29 と arm を含まない unit-30 の両方に wifi。
    const text = [i < 30 ? 'arm' : '', i < 2 ? 'arm arm' : '',
      i === 29 || i === 30 ? 'wifi' : '', i === 1 ? 'uart' : '', i === 2 ? 'mt8176' : ''];
    const slug = i === 0 ? 'tablet' : i === 3 ? 'maker' : `unit-${i}`;
    fs.writeFileSync(path.join(content, slug + '.md'), `---\nname: Unit ${i}\n---\n${text.join(' ')}\n`);
  }
  execFileSync(process.execPath, ['scripts/build-index.mjs', '--dist', path.join(base, 'empty'), '--out', out], {
    env: { ...process.env, CONTENT_DIR: path.join(base, 'content'), DATA_DIR: path.join(base, 'data'),
      STL_CACHE_DIR: path.join(base, 'cache'), STL_STOP_TOP_K: '2' },
  });
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

class El {
  value = '';
  href = '';
  text = '';
  children: El[] = [];
  form?: El;
  handlers = new Map<string, (e: any) => void>();
  classList = { add() {}, remove() {} };
  get childNodes() { return this.children; }
  get textContent(): string { return this.text + this.children.map((e) => e.textContent).join(''); }
  set textContent(value: string) { this.replaceChildren(); this.text = value; }
  replaceChildren() { this.text = ''; this.children = []; }
  appendChild(child: El) { this.children.push(child); return child; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener(key: string, fn: (e: any) => void) { this.handlers.set(key, fn); }
  submit() { this.handlers.get('submit')!({ preventDefault() {} }); }
}

async function client(intercept: (name: string) => Promise<Response | undefined> = async () => undefined) {
  const ids = new Map<string, El>();
  for (const name of ['fulltext-form', 'fulltext-input', 'search-results', 'search-info', 'search-status',
                      'site-search-input', 'search-suggestions']) ids.set(name, new El());
  const header = ids.get('site-search-input')!;
  header.form = new El();
  let url = new URL('https://example.invalid/search/');
  const location = {
    get href() { return url.href; },
    set href(value: string) { url = new URL(value, url); },
    get search() { return url.search; },
    get pathname() { return url.pathname; },
  };
  const paths: string[] = [];
  vi.stubGlobal('document', {
    querySelector: () => null, getElementById: (id: string) => ids.get(id) ?? null,
    createElement: () => new El(), createTextNode: (text: string) => Object.assign(new El(), { text }),
    addEventListener() {},
  });
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', { replaceState: (_: unknown, __: string, url: URL) => { location.href = url.href; } });
  vi.stubGlobal('window', { clearTimeout, setTimeout, addEventListener() {} });
  vi.stubGlobal('fetch', async (url: string) => {
    const name = decodeURIComponent(url.slice(1).split('?')[0]);
    paths.push(name);
    return await intercept(name) ?? (fs.existsSync(path.join(out, name)) ?
      Response.json(read(name)) : new Response(null, { status: 404 }));
  });
  await import('../src/scripts/search');
  (await import('../src/scripts/suggest')).initSuggest();
  return {
    paths, location,
    results: ids.get('search-results')!, status: ids.get('search-status')!, info: ids.get('search-info')!,
    suggestions: ids.get('search-suggestions')!,
    search(q: string) { ids.get('fulltext-input')!.value = q; ids.get('fulltext-form')!.submit(); },
    exact(q: string) { header.value = q; header.form!.submit(); },
  };
}

describe('検索クライアント', () => {
  it('混合 AND は x/ の上位 K 件以外も調べ、wifi 単独のページを落とす', async () => {
    const c = await client();
    expect(read('manifest.json').clippedTerms).toContain('arm');
    c.search('arm wifi');
    await turn();
    expect(c.results.children.map((li) => li.children[0].textContent)).toEqual(['Unit 29']);
    expect(c.paths.some((n) => n.startsWith('m/'))).toBe(true);
    expect(c.paths.some((n) => n.startsWith('x/'))).toBe(false);
    c.search('arm');
    await turn();
    expect(c.status.textContent).toContain('上位2件');
  });

  it('遅い文書取得が新しい結果に混入しない', async () => {
    const first = `d/${shardOf('unit-1', read('manifest.json').docShards)}.json`;
    let done!: () => void;
    const barrier = new Promise<void>((resolve) => { done = resolve; });
    const c = await client(async (name) => { if (name === first) await barrier; return undefined; });
    c.search('uart');
    await turn();
    expect(c.paths).toContain(first);
    c.search('mt8176');
    await turn();
    expect(c.results.children).toHaveLength(1);
    done();
    await turn();
    expect(c.results.children.map((li) => li.children[0].textContent)).toEqual(['Unit 2']);
  });

  for (const part of ['manifest.json', 't/', 'd/', 'm/']) {
    it(`${part} の失敗を0件と表示せず、次回は再取得する`, async () => {
      let failed = false;
      const c = await client(async (name) => {
        if (!failed && name.startsWith(part)) { failed = true; return new Response(null, { status: 503 }); }
      });
      c.search('arm wifi');
      await turn();
      expect(c.status.textContent).toContain('読み込めません');
      expect(c.info.textContent).toBe('');
      expect(c.results.children).toHaveLength(0);
      c.search('arm wifi');
      await turn();
      expect(c.results.children).toHaveLength(1);
    });
  }

  it('分割の一部を取得できない場合に不完全な結果を出さない', async () => {
    const c = await client(async (name) => {
      if (!name.startsWith('t/')) return;
      if (name.endsWith('.0.json')) return Response.json({ wifi: { 'unit-29': 1 } });
      if (name.endsWith('.1.json')) return new Response(null, { status: 404 });
      return Response.json({ split: 2 });
    });
    c.search('wifi');
    await turn();
    expect(c.status.textContent).toContain('読み込めません');
    expect(c.results.children).toHaveLength(0);
  });

  it('正常に取得した索引に存在しない語は0件', async () => {
    const c = await client();
    c.search('definitelymissing');
    await turn();
    expect(c.info.textContent).toContain('検索結果はありません');
  });

  it('未登録の候補キーだけが404なら全文検索へ進む', async () => {
    const c = await client();
    c.exact('unregistered');
    await turn();
    expect(c.location.search).toBe('?q=unregistered');
    expect(c.paths.some((n) => n.startsWith('k/'))).toBe(true);
  });

  for (const code of [404, 503]) it(`slug完全一致。候補の${code}後は再取得できる`, async () => {
    let failed = false;
    const c = await client(async (name) => {
      if (!failed && name === 's/tab.json') { failed = true; return new Response(null, { status: code }); }
    });
    c.exact('tablet');
    await turn();
    expect(c.suggestions.textContent).toContain('取得できません');
    c.exact('tablet');
    await turn();
    expect(c.location.pathname).toBe('/tablet/');
    c.exact('maker');
    await turn();
    expect(c.location.pathname).toBe('/maker/');
  });
});
