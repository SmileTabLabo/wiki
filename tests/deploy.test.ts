import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore JS モジュール
import { signRequest, parseListXml } from '../scripts/deploy/r2.mjs';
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

describe('R2 の一覧解析（N-19）', () => {
  it('Key と ETag の間に LastModified があっても読める', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>index.html</Key>
    <LastModified>2026-11-28T00:00:00.000Z</LastModified>
    <ETag>&quot;900150983cd24fb0d6963f7d28e17f72&quot;</ETag>
    <Size>123</Size>
  </Contents>
  <Contents>
    <Key>a&amp;b/page.html</Key>
    <ETag>"d41d8cd98f00b204e9800998ecf8427e"</ETag>
    <LastModified>2026-11-28T00:00:00.000Z</LastModified>
  </Contents>
</ListBucketResult>`;
    const { keys, truncated } = parseListXml(xml);
    expect(keys.get('index.html')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(keys.get('a&b/page.html')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(truncated).toBe(false);
  });
});

describe('headers', () => {
  it('本体用 CSP に必要な指令がある', () => {
    const h = siteHeaders();
    expect(h).toContain("default-src 'none'");
    expect(h).toContain("frame-ancestors 'none'");
    expect(h).toContain('X-Content-Type-Options: nosniff');
  });
  it('img-src は組織のパスまで絞る（N-10）', () => {
    const h = siteHeaders();
    expect(h).toContain('https://cdn.jsdelivr.net/gh/SmileTabLabo/');
    expect(h).toContain('https://raw.githubusercontent.com/SmileTabLabo/');
    expect(h).not.toContain('img-src \'self\' https://cdn.jsdelivr.net https://raw.githubusercontent.com');
  });
  it('検索用は CORS とキャッシュ', () => {
    const h = searchHeaders();
    expect(h).toContain('Access-Control-Allow-Origin: https://smiletablabo.pages.dev');
    expect(h).toContain('Cache-Control: public, max-age=60');
  });
});
