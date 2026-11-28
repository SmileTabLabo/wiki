import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * R2（S3 互換）への差分同期（W-23）。AWS SDK には依存せず、
 * SigV4 署名を自前で実装する。
 */

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

function amzDates(date) {
  const iso = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { amz: iso, day: iso.slice(0, 8) };
}

/** SigV4 署名。AWS 公式の検証ベクトルでテストしている（tests/deploy.test.ts） */
export function signRequest({ method, url, headers = {}, body = '', accessKey, secretKey, region, service, date = new Date() }) {
  const u = new URL(url);
  const { amz, day } = amzDates(date);
  const payloadHash = sha256(body);
  const all = {
    ...headers,
    host: u.host,
    'x-amz-date': amz,
    // S3 系では必須。それ以外（検証ベクトル等）では付けない
    ...(service === 's3' ? { 'x-amz-content-sha256': payloadHash } : {}),
  };
  const signedNames = Object.keys(all).sort();
  const canonicalHeaders = signedNames.map((n) => `${n}:${String(all[n]).trim()}\n`).join('');
  const canonicalRequest = [
    method,
    u.pathname,
    u.search.replace(/^\?/, ''),
    canonicalHeaders,
    signedNames.join(';'),
    payloadHash,
  ].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${secretKey}`, day);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return {
    ...all,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedNames.join(';')}, Signature=${signature}`,
  };
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

async function s3(cfg, method, key, body, extraHeaders = {}) {
  const url = `${cfg.endpoint}/${cfg.bucket}/${key}`;
  const headers = signRequest({
    method,
    url,
    headers: extraHeaders,
    body: body ?? '',
    accessKey: cfg.accessKey,
    secretKey: cfg.secretKey,
    region: 'auto',
    service: 's3',
  });
  const res = await fetch(url, { method, headers, body: body || undefined });
  if (!res.ok && res.status !== 404) {
    throw new Error(`R2 ${method} ${key} 失敗: ${res.status} ${await res.text().then((t) => t.slice(0, 200))}`);
  }
  return res;
}

async function listKeys(cfg) {
  const keys = new Map();
  let token = '';
  for (;;) {
    const url = `${cfg.endpoint}/${cfg.bucket}?list-type=2${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`;
    const headers = signRequest({
      method: 'GET',
      url,
      accessKey: cfg.accessKey,
      secretKey: cfg.secretKey,
      region: 'auto',
      service: 's3',
    });
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`R2 一覧失敗: ${res.status}`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Contents><Key>([^<]+)<\/Key><ETag>&quot;([0-9a-f]+)&quot;<\/ETag>/g)) {
      keys.set(decodeURIComponent(m[1]), m[2]);
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
    if (!truncated || !next) break;
    token = next[1];
  }
  return keys;
}

/** ローカルディレクトリを R2 バケットへ差分同期する */
export async function deployR2(dir, cfg) {
  const local = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else local.set(path.relative(dir, p).split(path.sep).join('/'), p);
    }
  };
  walk(dir);
  const remote = await listKeys(cfg);
  let put = 0;
  let del = 0;
  for (const [key, file] of local) {
    const data = fs.readFileSync(file);
    const md5 = createHash('md5').update(data).digest('hex');
    if (remote.get(key) === md5) continue;
    const type = CONTENT_TYPES[path.extname(key).toLowerCase()] ?? 'application/octet-stream';
    await s3(cfg, 'PUT', key.split('/').map(encodeURIComponent).join('/'), data, { 'content-type': type });
    put++;
  }
  for (const key of remote.keys()) {
    if (!local.has(key)) {
      await s3(cfg, 'DELETE', key.split('/').map(encodeURIComponent).join('/'));
      del++;
    }
  }
  console.log(`[r2] 同期完了: アップロード ${put} 件、削除 ${del} 件`);
}
