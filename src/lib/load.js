/**
 * コンテンツの統一ローダー（W-02）。
 * Astro（src/lib/content.ts）と scripts/*.mjs の両方から使う唯一の読み込み口。
 * front matter の区切りは自前で切り出し、YAML は yaml v2 の core スキーマで
 * 安全に解析する（別名・重複キー・merge キーはエラー。S-2 / NS-1 / NS-7 対策）。
 * 依存のない形にはできない（yaml に依存する）ため、検証規則の共有用には
 * src/lib/validate/index.js を別に用意する（W-29）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { slugProblem, filenameProblem } from './slug.js';
import { checkBodyLimits, checkFrontMatterLimits, checkYamlShape } from './limits.js';

export const COLLECTIONS = [
  'device', 'component', 'maker', 'series', 'category',
  'software', 'technique', 'analysis', 'project', 'glossary', 'page',
];

export const YAML_OPTIONS = {
  schema: 'core',
  uniqueKeys: true,
  maxAliasCount: 0,
  merge: false,
  prettyErrors: true,
};

export class LoadError extends Error {
  constructor(errors) {
    super(`コンテンツの読み込みに失敗しました（${errors.length} 件）:\n${errors.join('\n')}`);
    this.name = 'LoadError';
    this.errors = errors;
  }
}

function asList(v) {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

/**
 * front matter を切り出す。先頭行がちょうど `---` の場合だけ front matter とみなす。
 * `---js` のような言語指定は構文エラーにする。
 * @returns {{ fm: string|null, body: string, fmLine: number }}
 */
export function splitFrontMatter(raw, errors, label) {
  let text = String(raw ?? '');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n/g, '\n');
  const nl = text.indexOf('\n');
  const firstLine = nl === -1 ? text : text.slice(0, nl);
  if (firstLine !== '---') {
    if (/^---\S/.test(firstLine) || /^---\s+\S/.test(firstLine)) {
      errors.push(`${label}:1: front matter の言語指定は使えません`);
      return null;
    }
    return { fm: null, body: text, fmLine: 0 };
  }
  const lines = text.split('\n');
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---') { end = i; break; }
  }
  if (end === -1) {
    errors.push(`${label}:1: front matter の閉じ区切り --- がありません`);
    return null;
  }
  return {
    fm: lines.slice(1, end).join('\n'),
    body: lines.slice(end + 1).join('\n'),
    fmLine: 2,
  };
}

/**
 * YAML 文字列を安全に解析する。エラーは errors に積み、undefined を返す。
 */
export function parseFrontMatter(fm, errors, label, fmLine = 1) {
  if (fm === null || fm.trim() === '') return {};
  let data;
  try {
    data = parseYaml(fm, YAML_OPTIONS);
  } catch (e) {
    const line = typeof e?.linePos?.[0]?.line === 'number' ? fmLine + e.linePos[0].line - 1 : fmLine;
    const msg = String(e?.message ?? e).split('\n')[0];
    errors.push(`${label}:${line}: YAML の解析に失敗しました: ${msg}`);
    return undefined;
  }
  if (data === null || data === undefined) return {};
  if (typeof data !== 'object' || Array.isArray(data)) {
    errors.push(`${label}:${fmLine}: front matter の最上位はマッピングでなければなりません`);
    return undefined;
  }
  for (const p of checkYamlShape(data)) errors.push(`${label}:${fmLine}: ${p}`);
  return data;
}

/** data/*.yaml のような単独 YAML ファイルを安全に読む（失敗時は例外） */
export function parseYamlText(src, label = 'yaml') {
  const errors = [];
  let data;
  try {
    data = parseYaml(String(src ?? ''), YAML_OPTIONS);
  } catch (e) {
    const msg = String(e?.message ?? e).split('\n')[0];
    throw new Error(`${label}: YAML の解析に失敗しました: ${msg}`);
  }
  for (const p of checkYamlShape(data)) errors.push(`${label}: ${p}`);
  if (errors.length) throw new Error(errors.join('\n'));
  return data ?? {};
}

/**
 * content ディレクトリ配下の全ページを読む。
 * @param {string} contentDir
 * @returns {Array<{slug: string, collection: string, data: object, body: string, virtual?: boolean, path: string}>}
 * @throws {LoadError} 検証エラーを全件集めてから投げる
 */
export function loadContent(contentDir) {
  const errors = [];
  const pages = [];
  const slugOwner = new Map(); // slug -> [{collection, rel}]

  for (const col of COLLECTIONS) {
    const dir = path.join(contentDir, col);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
      const rel = `content/${col}/${file}`;
      const fp = filenameProblem(file);
      if (fp) { errors.push(`${rel}: ${fp}`); continue; }
      const slug = file.replace(/\.md$/, '');
      const sp = slugProblem(slug);
      if (sp) errors.push(`${rel}: ${sp}`);
      if (!slugOwner.has(slug)) slugOwner.set(slug, []);
      slugOwner.get(slug).push({ collection: col, rel });

      const raw = fs.readFileSync(path.join(dir, file), 'utf-8');
      const split = splitFrontMatter(raw, errors, rel);
      if (!split) continue;
      const data = parseFrontMatter(split.fm, errors, rel, split.fmLine);
      if (data === undefined) continue;

      // categories / parents の値は slug 形式でなければならない
      for (const field of ['categories', 'parents']) {
        for (const v of asList(data[field])) {
          const p = slugProblem(String(v));
          if (p) errors.push(`${rel}: ${field} の値が不正です: ${p}`);
        }
      }
      for (const p of checkFrontMatterLimits(data)) errors.push(`${rel}: ${p}`);
      for (const p of checkBodyLimits(split.body)) errors.push(`${rel}: ${p}`);

      pages.push({ slug, collection: col, data, body: split.body, path: rel });
    }
  }

  for (const [slug, owners] of slugOwner) {
    if (owners.length > 1) {
      const list = owners.map((o) => `${o.collection} (${o.rel})`).join('、');
      errors.push(`slug が重複しています: ${slug}: ${list}`);
    }
  }

  // 参照されているのに存在しないカテゴリは、一覧だけの仮想カテゴリにする（仕様6章）
  const existing = new Set(pages.map((p) => p.slug));
  const referenced = new Set();
  for (const p of pages) {
    for (const c of asList(p.data.categories)) referenced.add(String(c));
    for (const c of asList(p.data.parents)) referenced.add(String(c));
  }
  for (const slug of referenced) {
    if (!existing.has(slug)) {
      pages.push({
        slug,
        collection: 'category',
        data: { name: slug, categories: [], parents: [] },
        body: '',
        virtual: true,
        path: null,
      });
    }
  }

  if (errors.length) throw new LoadError(errors);
  return pages;
}

/**
 * 明示的にキャッシュを持つローダー。
 * ビルド時（STL_BUILD=1、scripts/build.mjs と Astro のビルド子プロセスが設定）は
 * プロセス内で一度だけ読み、呼び出しごとの stat を一切しない（N-1）。
 * dev ではファイル一覧と mtime/サイズの指紋が変わったら読み直すため、
 * 古いキャッシュが残らない（NP-9）。
 */
export function createLoader(contentDir) {
  let cached = null; // { fingerprint, pages }
  const fingerprint = () => {
    const parts = [];
    for (const col of COLLECTIONS) {
      const dir = path.join(contentDir, col);
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
        const st = fs.statSync(path.join(dir, file));
        parts.push(`${col}/${file}:${st.mtimeMs}:${st.size}`);
      }
    }
    return parts.join('|');
  };
  return {
    loadPages() {
      if (cached && process.env.STL_BUILD === '1') return cached.pages;
      const fp = fingerprint();
      if (cached && cached.fingerprint === fp) return cached.pages;
      const pages = loadContent(contentDir);
      cached = { fingerprint: fp, pages };
      return pages;
    },
    invalidate() { cached = null; },
  };
}
