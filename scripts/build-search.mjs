/**
 * Pagefind 日本語分かち書き索引化（仕様12章 検索2層の全文検索側）。
 * content の Markdown からプレーンテキストを作り、Intl.Segmenter で
 * 分かち書きしてから Pagefind Node API で索引化する。
 * writeFiles は PagefindUI 用アセット（pagefind-ui.js/css 等）も同時に出力する。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import * as pagefind from 'pagefind';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT_DIR = path.join(ROOT, 'content');
const COLLECTIONS = [
  'device', 'component', 'maker', 'series', 'category',
  'software', 'technique', 'analysis', 'project', 'glossary', 'page',
];

export function toPlainText(md) {
  let t = md ?? '';
  t = t.replace(/<llm>/g, '');
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' '); // 画像は alt を残さない（ノイズ回避。必要なら本文で言及される）
  t = t.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, slug, label) => ` ${label ?? slug} `);
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  t = t.replace(/^\[\^[^\]]+\]:/gm, '');
  t = t.replace(/\[\^[^\]]+\]/g, '');
  t = t.replace(/\{\{(ok|partial|ng|unknown)\}\}/g, (_m, k) => ({ ok: '動く', partial: '一部', ng: '動かない', unknown: '未確認' })[k]);
  t = t.replace(/^:::\S+(?:\{[^}]*\})?\s*$/gm, ' ');
  t = t.replace(/^:::\s*$/gm, ' ');
  t = t.replace(/<[^>]+>/g, ' '); // HTML タグ除去
  t = t.replace(/^[#>\-*+]+\s*/gm, ' ');
  t = t.replace(/[`*_~|]/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });
export function segmentJa(text) {
  return [...segmenter.segment(text)]
    .map((s) => s.segment.trim())
    .filter(Boolean)
    .join(' ');
}

async function main() {
  const { index, errors } = await pagefind.createIndex({ forceLanguage: 'ja' });
  if (!index) throw new Error(`createIndex failed: ${errors?.join('; ')}`);
  let count = 0;
  for (const col of COLLECTIONS) {
    const dir = path.join(CONTENT_DIR, col);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
      const slug = file.replace(/\.md$/, '');
      const { data, content } = matter(fs.readFileSync(path.join(dir, file), 'utf-8'));
      // name/model/aliases/marking を中心に、frontmatter の全スカラー値（type 等）も索引に含める。
      // 「カスタムROM」のように type にしか現れない語を取りこぼさないため。
      const head = Object.values(data)
        .flatMap((v) => (Array.isArray(v) ? v : v && typeof v !== 'object' ? [v] : []))
        .map(String)
        .join(' ');
      const plain = `${head} ${toPlainText(content)}`;
      const r = await index.addCustomRecord({
        url: `/${slug}/`,
        // 分かち書き形（部分語での検索用）と原文形（複合語そのままでの検索用）を両方入れる。
        // 片方だけだと「カスタムROM」のような複合語クエリが分かち書き後のトークンと一致しない。
        content: `${segmentJa(plain)} ${plain}`,
        language: 'ja',
        meta: { title: String(data.name ?? slug) },
      });
      if (r.errors?.length) console.error(slug, r.errors);
      count++;
    }
  }
  // トップページ（内容があるため対象に含める）
  const topText = 'SmileTabLabo Wiki ハードウェア ソフトウェア 解析 改造 復旧 開発 機器 部品 手法 配布物 カテゴリ 最近の更新 全文検索';
  await index.addCustomRecord({
    url: '/',
    content: segmentJa(topText),
    language: 'ja',
    meta: { title: 'トップページ' },
  });
  count++;
  const out = await index.writeFiles({ outputPath: path.join(ROOT, 'dist', 'pagefind') });
  console.log(`pagefind: indexed ${count} records -> ${out.outputPath}`);
  await pagefind.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
