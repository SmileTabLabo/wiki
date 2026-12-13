import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
// @ts-ignore JS モジュール
import { siteConfig } from '../../site.config.mjs';
// @ts-ignore JS モジュール
import { resolveMediaUrl, validateLedgerEntry } from './media-resolve.js';

/**
 * メディア解決（W-14）。
 * 本文中の論理パス /m/<sha256>.<ext> を配信 URL へ変換する。
 * 解決順と台帳検証の正本は media-resolve.js（指紋側と共有）。
 * 見つからなければプレースホルダに差し替えて警告する（ビルドは失敗させない）。
 */

export interface MediaEntry {
  repo: string;
  path: string;
  /** 初出コミット（jsDelivr の @commit に使う） */
  commit: string;
  size: number;
  bundledUrl?: string;
}

interface Manifest {
  byHash: Record<string, MediaEntry>;
}

let manifestCache: Manifest | null | undefined;
export const mediaWarnings: string[] = [];

export function loadMediaManifest(): Manifest | null {
  if (manifestCache !== undefined) return manifestCache;
  const file = process.env.STL_MEDIA_MANIFEST ?? path.resolve(process.env.STL_CACHE_DIR ?? '.cache', 'media.json');
  try {
    manifestCache = JSON.parse(fs.readFileSync(file, 'utf-8')) as Manifest;
  } catch {
    manifestCache = null;
  }
  return manifestCache;
}

export function invalidateMediaCache(): void {
  manifestCache = undefined;
  ledgerCache = undefined;
}

export interface LedgerEntry {
  sha256: string;
  ext: string;
  size?: number;
  name?: string;
  location: 'r2' | 'raw';
  key?: string;
  repo?: string;
  ref?: string;
}

let ledgerCache: Map<string, LedgerEntry> | undefined;

/** 台帳（data/files.yaml）を読む。不正な項目は警告して除外する（N-10） */
export function loadFilesLedger(): Map<string, LedgerEntry> {
  if (ledgerCache) return ledgerCache;
  ledgerCache = new Map();
  const org = String(siteConfig.GITHUB_REPO).split('/')[0];
  const file = process.env.STL_FILES_LEDGER ?? path.resolve(process.env.DATA_DIR ?? 'data', 'files.yaml');
  try {
    const doc = parseDocument(fs.readFileSync(file, 'utf-8'), {
      schema: 'core',
      uniqueKeys: true,
      maxAliasCount: 0,
      merge: false,
    });
    if (doc.errors.length) throw new Error(doc.errors[0].message);
    const root = doc.toJS() as { files?: unknown[] } | null;
    for (const raw of root?.files ?? []) {
      const { entry, error } = validateLedgerEntry(raw, org) as any;
      if (error) {
        console.warn(`[build] 台帳の項目を除外しました: ${error}`);
        continue;
      }
      ledgerCache.set((entry as LedgerEntry).sha256, entry as LedgerEntry);
    }
  } catch {
    // 台帳が無い・読めない場合は空として扱う（メディア側の解決に進む）
  }
  return ledgerCache;
}

export const PLACEHOLDER_SRC = '/assets/media-missing.svg';

const LOGICAL_RE = /^\/m\/([0-9a-f]{64})\.([a-z0-9]{2,5})$/;

/** 論理パス /m/<sha256>.<ext> を配信 URL へ解決する。解決できなければ null */
export function resolveMedia(logicalPath: string): string | null {
  const m = LOGICAL_RE.exec(logicalPath);
  if (!m) return null;
  return resolveMediaUrl(m[1], {
    ext: m[2],
    ledger: loadFilesLedger(),
    manifest: loadMediaManifest(),
    r2Base: siteConfig.R2_PUBLIC_BASE,
  }) as string | null;
}

function missing(logical: string): string {
  mediaWarnings.push(`メディアが見つかりません: ${logical}`);
  console.warn(`[build] メディアが見つかりません: ${logical}`);
  return PLACEHOLDER_SRC;
}

/**
 * HTML 中の <img src="/m/..."> と <a href="/m/..."> を解決済み URL へ差し替える（N-9）。
 * img には loading="lazy" と decoding="async" を付ける（W-14）。
 */
export function resolveMediaInHtml(html: string): string {
  return html.replace(/<(img|a)\b[^>]*>/g, (tag, name: string) => {
    const attr = name === 'img' ? 'src' : 'href';
    const re = new RegExp(`(\\s${attr}=")(/m/[0-9a-f]{64}\\.[a-z0-9]{2,5})(")`);
    const m = re.exec(tag);
    if (!m) return tag;
    const resolved = resolveMedia(m[2]);
    if (!resolved && name === 'img') {
      // 見つからない画像は大きなプレースホルダにせず、小さな注記にする（UI再設計）
      missing(m[2]);
      return `<span class="media-missing">メディアが見つかりません</span>`;
    }
    const url = resolved ?? missing(m[2]);
    let out = tag.replace(re, `$1${url}$3`);
    if (name === 'img') {
      if (!/\sloading=/.test(out)) out = out.replace(/<img/, '<img loading="lazy"');
      if (!/\sdecoding=/.test(out)) out = out.replace(/<img/, '<img decoding="async"');
    }
    return out;
  });
}
