/**
 * 計測用フィクスチャ生成（W-25）。
 * 決定的（シード付き）な合成コンテンツを作る。
 *
 *   node scripts/gen-fixtures.mjs --pages 1000 --images 100 --out <dir>
 *
 * 出力: <dir>/content/**、<dir>/media-manifest.json（画像参照の解決用）
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const val = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const PAGES = Number(val('--pages', 1000));
const IMAGES = Number(val('--images', 0));
const OUT = path.resolve(process.cwd(), val('--out', '.fixtures'));

// 決定的乱数（LCG）
let seed = 42;
const rnd = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const sha = (s) => createHash('sha256').update(s).digest('hex');

function main() {
  const content = path.join(OUT, 'content');
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const col of ['device', 'component', 'category', 'project', 'technique', 'maker', 'series']) {
    fs.mkdirSync(path.join(content, col), { recursive: true });
  }

  // カテゴリ: 50 個を DAG 状にする
  const catCount = Math.min(50, Math.max(5, Math.floor(PAGES / 20)));
  const cats = [];
  for (let i = 0; i < catCount; i++) {
    const slug = `cat-${i}`;
    cats.push(slug);
    const parents = i === 0 ? [] : [cats[Math.floor(rnd() * i)]];
    if (i > 3 && rnd() < 0.3) parents.push(cats[Math.floor(rnd() * i)]);
    fs.writeFileSync(
      path.join(content, 'category', `${slug}.md`),
      `---\nname: カテゴリ${i}\nparents: [${[...new Set(parents)].join(', ')}]\n---\nカテゴリ${i} の説明文です。\n`,
    );
  }
  // メーカーとシリーズ
  for (let i = 0; i < 10; i++) {
    fs.writeFileSync(
      path.join(content, 'maker', `maker-${i}.md`),
      `---\nname: メーカー${i}\ncategories: [${cats[i % catCount]}]\n---\nメーカー${i} の概要。\n`,
    );
  }

  const mediaByHash = {};
  const collections = ['device', 'component', 'project', 'technique'];
  const words = ['基板', '電源', '信号', '測定', '分解', '復旧', '解析', '配線', '電圧', '電流'];
  for (let i = 0; i < PAGES; i++) {
    const col = collections[i % collections.length];
    const slug = `${col}-${i}`;
    const cat = cats[i % catCount];
    const maker = `maker-${i % 10}`;
    const linkTarget = `${collections[(i + 1) % collections.length]}-${(i + 1) % PAGES}`;
    let img = '';
    if (IMAGES > 0 && i < IMAGES) {
      const h = sha(`fixture-image-${i}`);
      mediaByHash[h] = {
        repo: `SmileTabLabo/wiki-media-${h[0]}`,
        path: `${h.slice(0, 2)}/${h}.png`,
        commit: '0123456789abcdef0123456789abcdef01234567',
        size: 1024,
      };
      img = `\n\n![基板写真](/m/${h}.png)\n`;
    }
    const body = [
      `## 概要`,
      `${words[i % words.length]}に関する記録 ${i}。[[${linkTarget}]] も参照。`,
      ``,
      `| 項目 | 値 |`,
      `|---|---|`,
      `| 電圧 | 3.3V |`,
      `| 状態 | {{ok}} |`,
      img,
      `## 手順`,
      `シリアルコンソールへ接続し、ログを確認する（${i}）。`,
    ].join('\n');
    fs.writeFileSync(
      path.join(content, col, `${slug}.md`),
      `---\nname: ${col} ${i} 型番X${i}\nmodel: X${i}\nmaker: ${maker}\ncategories: [${cat}]\n---\n${body}\n`,
    );
  }

  fs.writeFileSync(
    path.join(OUT, 'media-manifest.json'),
    JSON.stringify({ version: 1, repos: {}, byHash: mediaByHash }),
  );
  console.log(`[fixtures] ページ ${PAGES + catCount + 10} 件、画像 ${IMAGES} 件 -> ${OUT}`);
}

main();
