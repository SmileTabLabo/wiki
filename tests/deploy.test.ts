import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore JS モジュール
import { signRequest } from '../scripts/deploy/r2.mjs';
// @ts-ignore JS モジュール
import { prepareGithubPages } from '../scripts/deploy/github-pages.mjs';
// @ts-ignore JS モジュール
import { siteHeaders, searchHeaders } from '../scripts/deploy/headers.mjs';

describe('SigV4 署名（AWS 公式の検証ベクトル）', () => {
  it('IAM の例と一致する', () => {
    const headers = signRequest({
      method: 'GET',
      url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08',
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
      accessKey: 'AKIDEXAMPLE',
      secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 'iam',
      date: new Date('2015-08-30T12:36:00Z'),
    });
    expect(headers.Authorization).toContain(
      'Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
    );
    expect(headers.Authorization).toContain('SignedHeaders=content-type;host;x-amz-date');
  });
});

describe('github-pages の prepare', () => {
  it('転送 HTML と .nojekyll を作り、_headers を除く', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-ghp-'));
    fs.writeFileSync(path.join(dir, '_headers'), 'x');
    fs.writeFileSync(path.join(dir, '_redirects'), 'x');
    fs.writeFileSync(path.join(dir, 'index.html'), '<html></html>');
    prepareGithubPages(dir);
    const red = fs.readFileSync(path.join(dir, 'zenpad-3s-10/index.html'), 'utf-8');
    expect(red).toContain('url=/z581kl/');
    expect(fs.existsSync(path.join(dir, '.nojekyll'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '_headers'))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('headers', () => {
  it('本体用 CSP に必要な指令がある', () => {
    const h = siteHeaders();
    expect(h).toContain("default-src 'none'");
    expect(h).toContain("frame-ancestors 'none'");
    expect(h).toContain('X-Content-Type-Options: nosniff');
  });
  it('検索用は CORS とキャッシュ', () => {
    const h = searchHeaders();
    expect(h).toContain('Access-Control-Allow-Origin: https://stl.pages.dev');
    expect(h).toContain('Cache-Control: public, max-age=60');
  });
});
