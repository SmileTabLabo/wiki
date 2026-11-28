import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../src/lib/render';
import { infoboxHtml, statusTableHtml } from '../src/lib/infobox';
import { sanitize } from '../src/lib/sanitize';
import { pageBySlug } from '../src/lib/content';

describe('ページ組み立て（W-11: 最後に1回だけサニタイズ）', () => {
  it('z581kl: 二重エスケープがなく、システム用 class が残る', () => {
    const page = pageBySlug('z581kl')!;
    const rendered = renderMarkdown(page.body, { sanitize: false });
    const assembled = infoboxHtml(page) + rendered.html + statusTableHtml(page);
    const html = sanitize(assembled);
    expect(html).not.toContain('&amp;amp;');
    expect(html).toContain('llm-notice');
    expect(html).toContain('class="infobox"');
    expect(html).not.toContain('data-stl-sys');
  });

  it('プロジェクトの動作状況が生成される', () => {
    const page = pageBySlug('z581kl-lineageos')!;
    const html = sanitize(statusTableHtml(page));
    expect(html).toContain('status-table');
    expect(html).toContain('動作状況');
  });
});
