import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
// @ts-ignore JS モジュール
import { siteConfig } from '../../site.config.mjs';

/**
 * メディア解決（W-14）。
 * 本文中の論理パス /m/<sha256>.<ext> を配信 URL へ変換する。
 * 解決順: 台帳（data/files.yaml）の r2 → raw → メディアリポジトリ台帳（jsDelivr）。
 * 見つからなければプレースホルダに差し替えて警告する（ビルドは失敗させない）。
 */

export interface MediaEntry {
  repo: string;
  path: string;
  /** 初出コミット（jsDelivr の @commit に使う） */
  commit: string;
  size: number;
}

interface Manifest {
  byHash: Record<string, MediaEntry>;
}

let manifestCache: Manifest | null | undefined;
export const mediaWarnings: string[] = [];

export function loadMediaManifest(): Manifest | null {
  if (manifestCache !== undefined) return manifestCache;
  const file = process.env.STL_MEDIA_MANIFEST ?? path.join(process.cwd(), '.cache/media.json');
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

interface LedgerEntry {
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

export function loadFilesLedger(): Map<string, LedgerEntry> {
  if (ledgerCache) return ledgerCache;
  ledgerCache = new Map();
  const file = process.env.STL_FILES_LEDGER ?? path.join(process.cwd(), 'data/files.yaml');
  try {
    const doc = parseDocument(fs.readFileSync(file, 'utf-8'), {
      schema: 'core',
      uniqueKeys: true,
      maxAliasCount: 0,
      merge: false,
    });
    if (doc.errors.length) throw new Error(doc.errors[0].message);
    const root = doc.toJS() as { files?: LedgerEntry[] } | null;
    for (const e of root?.files ?? []) {
      if (e && typeof e.sha256 === 'string') ledgerCache.set(e.sha256.toLowerCase(), e);
    }
  } catch {
    // 台帳が無い・読めない場合は空として扱う（メディア側の解決に進む）
  }
  return ledgerCache;
}

const JSDELIVR_MAX = 20 * 1024 * 1024;

export const PLACEHOLDER_SRC = '/assets/media-missing.svg';

/** 論理パス /m/<sha256>.<ext> を配信 URL へ解決する。解決できなければ null */
export function resolveMedia(logicalPath: string): string | null {
  const m = /^\/m\/([0-9a-f]{64})\.([a-z0-9]{2,5})$/.exec(logicalPath);
  if (!m) return null;
  const sha = m[1];

  const ledger = loadFilesLedger().get(sha);
  if (ledger) {
    if (ledger.location === 'r2') {
      if (!siteConfig.R2_PUBLIC_BASE || !ledger.key) return null;
      return `${siteConfig.R2_PUBLIC_BASE.replace(/\/$/, '')}/${ledger.key}`;
    }
    if (ledger.location === 'raw' && ledger.repo && ledger.key) {
      return `https://raw.githubusercontent.com/${ledger.repo}/${ledger.ref ?? 'master'}/${ledger.key}`;
    }
  }

  const entry = loadMediaManifest()?.byHash?.[sha];
  if (entry && entry.size <= JSDELIVR_MAX) {
    return `https://cdn.jsdelivr.net/gh/${entry.repo}@${entry.commit}/${entry.path}`;
  }
  return null;
}

/** HTML 中の <img src="/m/..."> を解決済み URL へ差し替える */
export function resolveMediaInHtml(html: string): string {
  return html.replace(/(<img[^>]*\ssrc=")(\/m\/[0-9a-f]{64}\.[a-z0-9]{2,5})(")/g, (_all, pre, logical, post) => {
    const url = resolveMedia(logical);
    if (url) return `${pre}${url}${post}`;
    mediaWarnings.push(`メディアが見つかりません: ${logical}`);
    console.warn(`[build] メディアが見つかりません: ${logical}`);
    return `${pre}${PLACEHOLDER_SRC}${post}`;
  });
}
