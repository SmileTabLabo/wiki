import { Marked } from 'marked';
import { pageExists, pageName } from './content';
import { sanitize } from './sanitize';

const marked = new Marked({ gfm: true, breaks: false });

export const STATUS_MAP: Record<string, { label: string; cls: string }> = {
  ok: { label: '動く', cls: 'status-ok' },
  partial: { label: '一部', cls: 'status-partial' },
  ng: { label: '動かない', cls: 'status-ng' },
  unknown: { label: '未確認', cls: 'status-unknown' },
  '': { label: '未確認', cls: 'status-unknown' },
};

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function headingId(text: string, n: number): string {
  const base = text.replace(/<[^>]+>/g, '').trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}\-_]/gu, '');
  return base || `section-${n}`;
}

export interface RenderedPage {
  html: string;
  toc: { depth: number; text: string; id: string }[];
}

/**
 * 本文 Markdown を公開側 HTML へ変換する。
 * 対応: 専用記法 :::warning / :::note / :::verify{状態} / :::collapse{タイトル} / :::sources、
 * 表セルバッジ {{ok}} 等、脚注 [^1]、内部リンク [[slug]]、<llm> 節告知。
 */
export function renderMarkdown(body: string): RenderedPage {
  const toc: { depth: number; text: string; id: string }[] = [];
  let text = body ?? '';

  // ---- 脚注定義を抽出 ----
  const footnotes = new Map<string, string>();
  text = text.replace(/^\[\^([^\]]+)\]:\s*(.+)$/gm, (_m, id, def) => {
    footnotes.set(id, def.trim());
    return '';
  });

  // ---- 内部リンク [[slug]] / [[slug|表示]] ----
  text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, slugRaw, label) => {
    const slug = String(slugRaw).trim();
    const disp = label ? String(label).trim() : (pageName(slug) ?? slug);
    const cls = pageExists(slug) ? '' : ' class="redlink"';
    return `<a href="/${esc(slug)}/"${cls}>${esc(disp)}</a>`;
  });

  // ---- 動作状態バッジ {{ok}} 等（表セル内想定だが行内でも可） ----
  text = text.replace(/\{\{(ok|partial|ng|unknown)\}\}/g, (_m, k) => {
    const s = STATUS_MAP[k];
    return `<span class="status-badge ${s.cls}">${s.label}</span>`;
  });

  // ---- 脚注参照 ----
  text = text.replace(/\[\^([^\]]+)\]/g, (_m, id) =>
    footnotes.has(id)
      ? `<sup class="footnote-ref" id="fnref-${esc(id)}"><a href="#fn-${esc(id)}">[${esc(id)}]</a></sup>`
      : `<sup>[${esc(id)}]</sup>`,
  );

  // ---- 行単位の前処理: <llm>（H2 直下）と専用記法ブロック ----
  const lines = text.split('\n');
  const placeholders = new Map<string, string>();
  let phCounter = 0;
  const ph = (html: string) => {
    const key = `@@STLPH${phCounter++}@@`;
    placeholders.set(key, html);
    return key;
  };

  const out: string[] = [];
  let pendingLlmSection = false; // 直前の H2 直下に <llm> があった
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 専用記法ブロック開始
    const dirMatch = trimmed.match(/^:::(warning|note|verify|collapse|sources)(?:\{([^}]*)\})?\s*$/);
    if (dirMatch) {
      const kind = dirMatch[1];
      const arg = (dirMatch[2] ?? '').trim();
      // :::verify{状態} は単独行で完結する（閉じ ::: は不要）
      if (kind === 'verify') {
        out.push(ph(`<p class="verify-line"><span class="verify-badge">検証: ${esc(arg)}</span></p>`));
        i++;
        continue;
      }
      const inner: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== ':::') {
        inner.push(lines[i]);
        i++;
      }
      i++; // 終端 ::: を読み飛ばす
      const innerMd = inner.join('\n');
      let html: string;
      if (kind === 'warning' || kind === 'note') {
        const innerHtml = marked.parse(innerMd) as string;
        html = `<div class="directive directive-${kind}"><div class="directive-title">${kind === 'warning' ? '警告' : '注記'}</div>${innerHtml}</div>`;
      } else if (kind === 'verify') {
        const state = arg || innerMd.trim();
        html = `<p class="verify-line"><span class="verify-badge">検証: ${esc(state)}</span></p>`;
      } else if (kind === 'collapse') {
        const innerHtml = marked.parse(innerMd) as string;
        html = `<details class="collapse-block"><summary>${esc(arg || '詳細')}</summary><div class="collapse-body">${innerHtml}</div></details>`;
      } else {
        // sources: 行頭 "- " の出典リスト。各行末尾の <llm> は「LLM」小ラベルにする
        const items = inner
          .filter((l) => l.trim().startsWith('- '))
          .map((l) => {
            let item = l.trim().replace(/^- /, '');
            let llm = false;
            if (/<llm>\s*$/.test(item)) {
              llm = true;
              item = item.replace(/<llm>\s*$/, '').trim();
            }
            const itemHtml = marked.parseInline(item) as string;
            return `<li>${itemHtml}${llm ? ' <span class="llm-label">LLM</span>' : ''}</li>`;
          });
        html = `<div class="sources"><div class="sources-title">出典</div><ul>${items.join('')}</ul></div>`;
      }
      out.push(ph(html));
      continue;
    }

    // <llm> 単独行
    if (trimmed === '<llm>') {
      pendingLlmSection = true;
      i++;
      continue;
    }
    // その他の <llm> タグは除去
    const cleaned = line.replace(/<llm>/g, '');

    if (/^##\s+/.test(cleaned)) {
      out.push(cleaned);
      i++;
      // 見出し直後の <llm> を探す（空行を挟んでもよい）
      let j = i;
      while (j < lines.length && lines[j].trim() === '') j++;
      if (j < lines.length && lines[j].trim() === '<llm>') {
        out.push(ph('<div class="llm-notice"><span class="llm-notice-icon">i</span>この節は LLM によって書かれた内容を含んでいます。</div>'));
        i = j + 1;
      }
      pendingLlmSection = false;
      continue;
    }
    if (pendingLlmSection) pendingLlmSection = false;
    out.push(cleaned);
    i++;
  }

  let processed = out.join('\n');

  // ---- marked で変換（見出し ID と目次を収集） ----
  let hCounter = 0;
  const renderer = {
    heading(token: any) {
      const depth: number = token.depth;
      const rawText: string = token.text ?? '';
      const inline = (this as any).parser.parseInline(token.tokens) as string;
      const id = headingId(rawText, hCounter++);
      if (depth === 2 || depth === 3) toc.push({ depth, text: rawText, id });
      return `<h${depth} id="${esc(id)}">${inline}</h${depth}>\n`;
    },
    table(token: any) {
      // 既定レンダラに任せつつ wikitable クラスを付ける
      const headerCells = token.header
        .map((c: any) => `<th>${(this as any).parser.parseInline(c.tokens)}</th>`)
        .join('');
      const rows = token.rows
        .map(
          (r: any[]) =>
            `<tr>${r.map((c: any) => `<td>${(this as any).parser.parseInline(c.tokens)}</td>`).join('')}</tr>`,
        )
        .join('');
      return `<table class="wikitable"><thead><tr>${headerCells}</tr></thead><tbody>${rows}</tbody></table>\n`;
    },
  };
  const m = new Marked({ gfm: true, breaks: false, renderer });
  let html = m.parse(processed) as string;

  // プレースホルダを復元（段落で包まれていたら外す）
  for (const [key, val] of placeholders) {
    html = html.replace(`<p>${key}</p>`, val).replace(key, val);
  }

  // ---- 脚注欄 ----
  if (footnotes.size > 0) {
    const items = [...footnotes.entries()]
      .map(([id, def]) => `<li id="fn-${esc(id)}">${marked.parseInline(def)} <a href="#fnref-${esc(id)}" class="footnote-back">↑</a></li>`)
      .join('');
    html += `<div class="footnotes"><hr /><ol>${items}</ol></div>`;
  }

  // 制限付き HTML のサニタイズ（仕様6章）。自前生成分も含め最終出力に一律適用する
  html = sanitize(html);

  return { html, toc };
}
