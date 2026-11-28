import { describe, it, expect } from 'vitest';
import { infoboxHtml } from '../src/lib/infobox';
import { loadPages, pageBySlug } from '../src/lib/content';

describe('infobox の関連表示（実コンテンツ）', () => {
  it('mt8176 の CPU と GPU は文字列で表示される', () => {
    const mt = pageBySlug('mt8176')!;
    const html = infoboxHtml(mt);
    expect(html).toContain('ARM Cortex-A72');
    expect(html).toContain('PowerVR GX6250');
    expect(html).not.toContain('href="/arm-cortex-a72');
    // manufacturer は slug なのでリンクになる
    expect(html).toContain('<a href="/mediatek/">MediaTek</a>');
  });

  it('z581kl の maker / series / soc はリンクになる', () => {
    const z = pageBySlug('z581kl')!;
    const html = infoboxHtml(z);
    expect(html).toContain('<a href="/asus/">ASUS</a>');
    expect(html).toContain('<a href="/mt8176/">MediaTek MT8176</a>');
  });

  it('ページが読み込める', () => {
    expect(loadPages().length).toBeGreaterThan(0);
  });
});
