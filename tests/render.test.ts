import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderMarkdown } from '../src/lib/render';

const render = (md: string) => renderMarkdown(md);

describe('renderMarkdown', () => {
  it('コードブロックの中は変換しない', () => {
    const md = '```\n[[ -f x ]]\n:::note\n<llm>\n[^1]\n```\n\n`[[code]]` と `:::x`';
    const { html } = render(md);
    expect(html).toContain('[[ -f x ]]');
    expect(html).toContain(':::note');
    expect(html).toContain('&lt;llm&gt;');
    expect(html).toContain('[[code]]');
    expect(html).not.toContain('llm-notice');
  });

  it('内部リンクはページ名で引ける。転送も解決する', () => {
    const { html, links } = render('[[mt8176]] と [[zenpad-3s-10]] と [[no-such-page]]');
    expect(html).toContain('<a href="/mt8176/">MediaTek MT8176</a>');
    expect(html).toContain('<a href="/z581kl/">ASUS ZenPad 3S 10</a>');
    expect(html).toContain('class="redlink"');
    expect(html).toContain('/admin/new?slug=no-such-page');
    expect(links).toContain('mt8176');
  });

  it('$& を含む警告枠が壊れない', () => {
    const { html } = render(':::warning\n価格は $& と $` と $\' です\n:::');
    expect(html).toContain('directive-warning');
    expect(html).toContain('$&amp;');
  });

  it('閉じ ::: 忘れは段落として扱い、警告を出す', () => {
    const { html, warnings } = render(':::note\n飲み込まれるはずのない本文\n\n次の段落');
    expect(warnings.join('')).toMatch(/閉じ ::: がありません/);
    expect(html).toContain('飲み込まれるはずのない本文');
    expect(html).toContain('次の段落');
  });

  it('入れ子の専用記法', () => {
    const { html } = render(':::collapse{外}\n:::note\n内側\n:::\n:::');
    expect(html).toContain('collapse-block');
    expect(html).toContain('directive-note');
    expect(html).toContain('内側');
  });

  it('<llm> の表記揺れで告知が出る', () => {
    for (const tag of ['<llm>', '<LLM>', '<llm/>', '<llm >']) {
      const { html } = render(`## 節\n${tag}\n\n本文`);
      expect(html, tag).toContain('llm-notice');
    }
  });

  it('先頭に空白のある見出しでも告知が出る', () => {
    const { html } = render('  ## 節\n<llm>\n\n本文');
    expect(html).toContain('llm-notice');
  });

  it('見出し以外の位置の <llm> は除去して警告', () => {
    const { html, warnings } = render('本文の途中\n\n<llm>\n\n## 節ではない');
    expect(html).not.toContain('<llm');
    expect(warnings.join('')).toMatch(/見出し直下でのみ/);
  });

  it('脚注は参照順に番号を振る', () => {
    const md = '本文[^b]と[^a]。\n\n[^a]: 定義A\n[^b]: 定義B';
    const { html } = render(md);
    expect(html).toContain('<a href="#fn-b">[1]</a>');
    expect(html).toContain('<a href="#fn-a">[2]</a>');
    expect(html).toContain('<li id="fn-b"');
    expect(html.indexOf('定義B')).toBeLessThan(html.indexOf('定義A'));
  });

  it('未定義の脚注参照はそのまま出す', () => {
    const { html } = render('本文[^missing]');
    expect(html).toContain('<sup>[missing]</sup>');
  });

  it('表の列揃えが class になる', () => {
    const md = '| a | b |\n|:--|--:|\n| 1 | 2 |';
    const { html } = render(md);
    expect(html).toContain('<th class="align-left">a</th>');
    expect(html).toContain('<td class="align-right">2</td>');
    expect(html).not.toContain('style=');
  });

  it('見出し id の重複に連番を付ける', () => {
    const { toc } = render('## 同じ\n\n## 同じ\n\n## 同じ');
    expect(toc.map((t) => t.id)).toEqual(['同じ', '同じ-2', '同じ-3']);
  });

  it('状態バッジ', () => {
    const { html } = render('| 状態 |\n|---|\n| {{ok}} |');
    expect(html).toContain('status-badge status-ok');
    expect(html).toContain('動く');
  });

  it('出典の <llm> は LLM ラベルになる', () => {
    const { html } = render(':::sources\n- 資料A <llm>\n- 資料B\n:::');
    expect(html).toContain('llm-label');
    expect(html).toContain('資料A');
    expect(html).toContain('資料B');
  });

  it('最悪ケースの入力が速く終わる', () => {
    const md = `${'[[[['.repeat(2000)}\n${'<<<<'.repeat(2000)}\n${':::verify{x}\n'.repeat(400)}`;
    const start = Date.now();
    render(md);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('z581kl の実コンテンツ', () => {
    const body = fs.readFileSync(path.join(process.cwd(), 'content/device/z581kl.md'), 'utf-8');
    const fmEnd = body.indexOf('\n---', 3);
    const md = body.slice(fmEnd + 4);
    const { html, toc, warnings } = render(md);
    expect(warnings).toEqual([]);
    expect(html).toContain('llm-notice');
    expect(html).toContain('verify-badge');
    expect(html).toContain('検証: 実機で確認済み');
    expect(html).toContain('directive-warning');
    expect(html).toContain('sources');
    expect(html).toContain('status-ok');
    expect(toc.some((t) => t.text === '分解')).toBe(true);
  });
});
