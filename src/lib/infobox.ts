import { asArray, pageExists, pageName, type PageEntry } from './content';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** slug 参照としてリンク化する項目 */
const LINK_FIELDS = new Set([
  'maker', 'manufacturer', 'series', 'soc', 'cpu', 'gpu', 'chipmaker',
  'target_device', 'target', 'developer', 'successor', 'predecessor', 'related_soc',
]);

/** 項目ラベル（日本語）と表示順 */
export const FIELD_DEFS: { key: string; label: string }[] = [
  { key: 'model', label: '型番' },
  { key: 'aliases', label: '別名' },
  { key: 'marking', label: 'マーキング' },
  { key: 'device_type', label: '機器種別' },
  { key: 'type', label: '種別' },
  { key: 'maker', label: '製造元' },
  { key: 'manufacturer', label: 'メーカー' },
  { key: 'developer', label: '開発元' },
  { key: 'series', label: 'シリーズ' },
  { key: 'status', label: '状態' },
  { key: 'version', label: '版' },
  { key: 'soc', label: 'SoC' },
  { key: 'cpu', label: 'CPU' },
  { key: 'gpu', label: 'GPU' },
  { key: 'chipmaker', label: 'チップメーカー' },
  { key: 'architecture', label: 'アーキテクチャ' },
  { key: 'process', label: 'プロセス' },
  { key: 'ram', label: 'RAM' },
  { key: 'storage', label: 'ストレージ' },
  { key: 'rom', label: 'ROM' },
  { key: 'display', label: 'ディスプレイ' },
  { key: 'os', label: 'OS' },
  { key: 'wifi', label: '無線LAN' },
  { key: 'bluetooth', label: 'Bluetooth' },
  { key: 'ports', label: '端子' },
  { key: 'sensors', label: 'センサー' },
  { key: 'camera', label: 'カメラ' },
  { key: 'speaker', label: 'スピーカー' },
  { key: 'battery', label: 'バッテリー' },
  { key: 'package', label: 'パッケージ' },
  { key: 'license', label: 'ライセンス' },
  { key: 'target_device', label: '対象機器' },
  { key: 'target', label: '対象' },
  { key: 'method', label: '手法' },
  { key: 'scope', label: '適用範囲' },
  { key: 'verified_targets', label: '検証済み対象' },
  { key: 'tools', label: '必要な道具' },
  { key: 'reading', label: '読み' },
  { key: 'successor', label: '後継組織' },
  { key: 'predecessor', label: '前身組織' },
  { key: 'distribution_url', label: '配布リンク' },
  { key: 'source_url', label: 'ソースリンク' },
  { key: 'author', label: '作成者' },
];

const SKIP = new Set(['name', 'categories', 'parents', 'updated', 'status_map', 'specs', 'template']);

function valueHtml(key: string, v: any): string {
  if (LINK_FIELDS.has(key) || key === 'verified_targets' || key === 'series') {
    return asArray(v)
      .map((slug) => {
        const s = String(slug);
        const name = pageName(s);
        if (name) return `<a href="/${esc(s)}/">${esc(name)}</a>`;
        return `<a href="/${esc(s)}/" class="redlink">${esc(s)}</a>`;
      })
      .join('、');
  }
  if (typeof v === 'string' && /^https?:\/\//.test(v)) {
    return `<a href="${esc(v)}" rel="nofollow noopener">${esc(v)}</a>`;
  }
  return esc(asArray(v).map(String).join('、'));
}

/** frontmatter から Infobox（スペック表）を自動生成する */
export function infoboxHtml(page: PageEntry): string {
  const d = page.data;
  const rows: string[] = [];
  for (const def of FIELD_DEFS) {
    const v = d[def.key];
    if (v === undefined || v === null || v === '') continue;
    rows.push(`<tr><th>${def.label}</th><td>${valueHtml(def.key, v)}</td></tr>`);
  }
  // 自由スペック項目
  if (d.specs && typeof d.specs === 'object') {
    for (const [k, v] of Object.entries(d.specs)) {
      if (v === undefined || v === null || v === '') continue;
      rows.push(`<tr><th>${esc(k)}</th><td>${esc(String(v))}</td></tr>`);
    }
  }
  if (rows.length === 0) return '';
  const title = esc(String(d.name ?? page.slug));
  return `<table class="infobox"><caption>${title}</caption><tbody>${rows.join('')}</tbody></table>`;
}

/** project の status_map から動作状況表を自動生成する（実在する機能の行だけ） */
export const STATUS_VALUE_LABEL: Record<string, string> = {
  ok: '動く',
  partial: '一部',
  ng: '動かない',
  unknown: '未確認',
  '': '未確認',
};
export const STATUS_VALUE_CLS: Record<string, string> = {
  ok: 'status-cell-ok',
  partial: 'status-cell-partial',
  ng: 'status-cell-ng',
  unknown: 'status-cell-unknown',
  '': 'status-cell-unknown',
};

export function statusTableHtml(page: PageEntry): string {
  const map = page.data.status_map;
  if (!map || typeof map !== 'object') return '';
  const rows = Object.entries(map).map(([feature, v]) => {
    const key = String(v ?? '');
    const label = STATUS_VALUE_LABEL[key] ?? esc(key);
    const cls = STATUS_VALUE_CLS[key] ?? 'status-cell-unknown';
    return `<tr><th>${esc(feature)}</th><td class="${cls}">${esc(label)}</td></tr>`;
  });
  if (rows.length === 0) return '';
  return `<h2 id="動作状況">動作状況</h2><table class="wikitable status-table"><thead><tr><th>機能</th><th>状態</th></tr></thead><tbody>${rows.join('')}</tbody></table><p class="status-legend">凡例: 動く / 一部 / 動かない / （空欄）未確認</p>`;
}
