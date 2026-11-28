import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { sanitize } from '../src/lib/sanitize';
import { renderMarkdown } from '../src/lib/render';

describe('sanitize', () => {
  it('script は中身ごと除去', () => {
    expect(sanitize('<p>a</p><script>alert(1)</script>')).not.toContain('alert');
  });
  it('javascript: URL を除去', () => {
    const out = sanitize('<a href="javascript:alert(1)">x</a>');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('href');
  });
  it('プロトコル相対 URL を除去', () => {
    expect(sanitize('<a href="//evil.example/x">x</a>')).not.toContain('evil');
  });
  it('バックスラッシュ入りの href を除去', () => {
    expect(sanitize('<a href="/\\evil.example">x</a>')).not.toContain('evil');
  });
  it('イベント属性を除去', () => {
    const out = sanitize('<img src="/m/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png" onerror="alert(1)">');
    expect(out).not.toContain('onerror');
  });
  it('外部画像の src を除去する（/m/ の論理パスだけ許可）', () => {
    const out = sanitize('<img src="https://evil.example/x.png" alt="x">');
    expect(out).not.toContain('evil.example');
    const ok = sanitize('<img src="/m/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp" alt="x">');
    expect(ok).toContain('/m/aaaa');
  });
  it('外部 https リンクに rel を強制', () => {
    const out = sanitize('<a href="https://example.com/">x</a>');
    expect(out).toContain('rel="nofollow ugc noopener"');
  });
  it('システム用 class は目印なしでは消える', () => {
    const out = sanitize('<div class="llm-notice">偽</div><ul class="search-suggestions open"><li>x</li></ul>');
    expect(out).not.toContain('llm-notice');
    expect(out).not.toContain('search-suggestions');
  });
  it('利用者の id には u- が付く', () => {
    const out = sanitize('<div id="site-search-input">x</div>');
    expect(out).toContain('id="u-site-search-input"');
  });
  it('タスクリストの checkbox だけ input を残す', () => {
    const ok = sanitize('<input type="checkbox" disabled checked>');
    expect(ok).toContain('type="checkbox"');
    const ng = sanitize('<input type="text" value="x">');
    expect(ng).not.toContain('<input');
  });
  it('style 属性は除去', () => {
    expect(sanitize('<p style="color:red">x</p>')).not.toContain('style');
  });
});

describe('XSS フィクスチャ（attacks.md の描画結果）', () => {
  const body = fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/xss/attacks.md'), 'utf-8');
  const fmEnd = body.indexOf('\n---', 3);
  const { html } = renderMarkdown(body.slice(fmEnd + 4));

  it('危険な断片が残らない', () => {
    for (const bad of [
      'javascript:', 'onerror', 'onload', 'data:text/html', '<script', '<style',
      '<iframe', '<form', 'evil.example', 'JaVaScRiPt',
    ]) {
      expect(html, bad).not.toContain(bad);
    }
  });
  it('偽 UI の class が消える', () => {
    expect(html).not.toContain('llm-notice');
    expect(html).not.toContain('search-suggestions');
  });
  it('id は u- 接頭辞になる', () => {
    expect(html).toContain('u-site-search-input');
    expect(html).not.toContain('id="fn-1"');
  });
});
