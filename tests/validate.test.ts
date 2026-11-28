import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-ignore JS モジュール
import { RULES, checkSlug, checkFrontMatter, checkBody } from '../src/lib/validate/index.js';
// @ts-ignore JS モジュール
import { splitFrontMatter, parseFrontMatter } from '../src/lib/load.js';
import { ALLOWED_TAGS, SYSTEM_CLASSES, USER_CLASSES } from '../src/lib/sanitize';

const FIX = path.join(process.cwd(), 'tests/fixtures/validation');

describe('共有検証ルール（W-29）', () => {
  it('フィクスチャと期待結果が一致する', () => {
    for (const name of ['valid', 'bad-category', 'bad-status']) {
      const raw = fs.readFileSync(path.join(FIX, `${name}.md`), 'utf-8');
      const errors: string[] = [];
      const split = splitFrontMatter(raw, errors, name);
      expect(split, name).toBeTruthy();
      const data = parseFrontMatter(split.fm, errors, name, split.fmLine);
      const problems = [...checkFrontMatter(data), ...checkBody(split.body)];
      const expected = JSON.parse(fs.readFileSync(path.join(FIX, `${name}.json`), 'utf-8'));
      expect(problems, name).toEqual(expected.problems);
    }
  });

  it('checkSlug', () => {
    expect(checkSlug('z581kl')).toBeNull();
    expect(checkSlug('admin')).toMatch(/予約/);
    expect(checkSlug('Foo')).toBeTruthy();
  });

  it('sanitize の規則は RULES と同一', () => {
    expect(ALLOWED_TAGS).toEqual(RULES.allowedTags);
    expect(SYSTEM_CLASSES).toEqual(RULES.systemClasses);
    expect(USER_CLASSES).toEqual(RULES.userClasses);
  });

  it('RULES に上限と slug パターンがある', () => {
    expect(RULES.limits.bodyBytes).toBe(1024 * 1024);
    expect(RULES.slugPattern).toContain('a-z0-9');
    expect(RULES.statusMapValues).toEqual(['ok', 'partial', 'ng', '']);
  });
});
