/**
 * 計測用フィクスチャ生成（W-25）。
 * 決定的（シード付き）な合成コンテンツを作る。
 *
 *   node scripts/gen-fixtures.mjs --pages 1000 --images 100 --commits 10000 --out <dir>
 *
 * 出力: <dir>/content/**、<dir>/data/redirects.yaml、<dir>/media-manifest.json
 * --commits C（>0）では <dir> を git リポジトリにし、C 件のコミット履歴を
 * git fast-import で作る（最近の更新の処理量も計測対象になる、N-2）。
 * 履歴の最終状態に作業ツリーをそろえるため、最後に reset --hard する。
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const val = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const PAGES = Number(val('--pages', 1000));
const IMAGES = Number(val('--images', 0));
const COMMITS = Number(val('--commits', 0));
const OUT = path.resolve(process.cwd(), val('--out', '.fixtures'));

// 決定的乱数（LCG）
let seed = 42;
const rnd = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const sha = (s) => createHash('sha256').update(s).digest('hex');

const AUTHOR = 'yuma shimizu <46545607+mouseos@users.noreply.github.com>';
const BASE_TS = 1764000000; // 2025-11-25 頃

function makeContent() {
  const content = path.join(OUT, 'content');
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
  const pageFiles = [];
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
      // 中頻度（約33%）の語。除外基準（5割）には届かず転置リストに残る（M-3）
      ...(i % 3 === 0 ? [`無線モジュールを搭載する。`] : []),
      `## 手順`,
      `シリアルコンソールへ接続し、ログを確認する（${i}）。`,
    ].join('\n');
    // 関係フィールドの逆引きが規模でも効くよう、対象機器への関係を持たせる（M-3）
    const targetDevice =
      col === 'project' || col === 'technique' ? `target_device: device-${i - (i % 4)}\n` : '';
    const rel = `content/${col}/${slug}.md`;
    fs.writeFileSync(
      path.join(OUT, rel),
      `---\nname: ${col} ${i} 型番X${i}\nmodel: X${i}\nmaker: ${maker}\ncategories: [${cat}]\n${targetDevice}---\n${body}\n`,
    );
    pageFiles.push(rel);
  }

  fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'data', 'redirects.yaml'), '# 転送表（フィクスチャ）\n');

  fs.writeFileSync(
    path.join(OUT, 'media-manifest.json'),
    JSON.stringify({ version: 1, repos: {}, byHash: mediaByHash }),
  );
  return { pageFiles, total: PAGES + catCount + 10 };
}

/** fast-import のストリームを組み立てて流し込む */
function makeHistory(pageFiles) {
  const init = spawnSync('git', ['init', '-q', '-b', 'master', '.'], { cwd: OUT, encoding: 'utf-8' });
  if (init.status !== 0) throw new Error(`git init 失敗: ${init.stderr}`);

  const chunks = [];
  const push = (s) => chunks.push(Buffer.isBuffer(s) ? s : Buffer.from(s, 'utf-8'));
  let mark = 0;
  const blobMark = (content) => {
    mark++;
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8');
    push(`blob\nmark :${mark}\ndata ${data.length}\n`);
    push(data);
    push('\n');
    return mark;
  };
  const commit = (ts, message, changes) => {
    mark++;
    const m = mark;
    // from は書かない（同じブランチへの連続コミットは fast-import がつなぐ）
    push(`commit refs/heads/master\nmark :${m}\nauthor ${AUTHOR} ${ts} +0000\ncommitter ${AUTHOR} ${ts} +0000\ndata ${Buffer.byteLength(message)}\n${message}\n`);
    for (const [mode, blob, file] of changes) {
      push(`M ${mode} :${blob} ${file}\n`);
    }
    push('\n');
    return m;
  };

  // 初回コミット: 全ファイル
  const initial = [];
  const allFiles = [...pageFiles, 'data/redirects.yaml'];
  const walk = (dir, base) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, base);
      else if (!allFiles.includes(path.relative(base, p).split(path.sep).join('/'))) {
        allFiles.push(path.relative(base, p).split(path.sep).join('/'));
      }
    }
  };
  walk(path.join(OUT, 'content'), OUT);
  for (const rel of allFiles) {
    initial.push(['100644', blobMark(fs.readFileSync(path.join(OUT, rel))), rel]);
  }
  commit(BASE_TS, '初期コンテンツ\n', initial);

  // 以後のコミット: ページを1件ずつ書き換える
  const current = new Map(pageFiles.map((rel) => [rel, fs.readFileSync(path.join(OUT, rel), 'utf-8')]));
  for (let i = 1; i < COMMITS; i++) {
    const rel = pageFiles[i % pageFiles.length];
    const next = `${current.get(rel)}編集 ${i}。\n`;
    current.set(rel, next);
    const b = blobMark(next);
    const trailer = i % 10 === 0 ? '\n\nCo-authored-by: Fixture Editor <editor@example.com>' : '';
    commit(BASE_TS + i * 60, `ページを更新 ${i}${trailer}\n`, [['100644', b, rel]]);
  }

  push('done\n');
  const stream = Buffer.concat(chunks);
  const fi = spawnSync('git', ['fast-import', '--quiet', '--done'], {
    cwd: OUT,
    input: stream,
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (fi.status !== 0) throw new Error(`git fast-import 失敗: ${fi.stderr?.toString().slice(0, 500)}`);
  const reset = spawnSync('git', ['reset', '--quiet', '--hard', 'HEAD'], { cwd: OUT, encoding: 'utf-8' });
  if (reset.status !== 0) throw new Error(`git reset 失敗: ${reset.stderr}`);
}

function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const { pageFiles, total } = makeContent();
  if (COMMITS > 0) makeHistory(pageFiles);
  console.log(`[fixtures] ページ ${total} 件、画像 ${IMAGES} 件、コミット ${COMMITS} 件 -> ${OUT}`);
}

main();
