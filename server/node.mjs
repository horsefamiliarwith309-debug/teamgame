import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import app from '../dist/server/index.js';
import { openDatabase } from './sqlite.mjs';
import { weeklyJob } from './special.mjs';
import { beijingDay } from './daily.mjs';

const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
const railwayVolume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
const host = process.env.HOST || (railwayDomain ? '0.0.0.0' : '127.0.0.1');
const port = Number(process.env.PORT || 8080);
const defaultOrigin = railwayDomain ? `https://${railwayDomain}` : `http://localhost:${port}`;
const origin = new URL(process.env.PUBLIC_ORIGIN || defaultOrigin);
const trustProxy = process.env.TRUST_PROXY === '1';
const dbPath = process.env.DATABASE_PATH
  ? resolve(process.env.DATABASE_PATH)
  : resolve(railwayVolume || '.local', 'cougeshi.sqlite');
const verificationDir = resolve(dirname(dbPath), 'wechat-verification');
const maxBodyBytes = 4096;

if (railwayDomain && !railwayVolume && !process.env.DATABASE_PATH) {
  throw new Error('Attach a persistent volume for game accounts and daily scores.');
}
if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== `${origin.origin}/`) {
  throw new Error('PUBLIC_ORIGIN must be an HTTP(S) origin without a path.');
}
if (origin.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
  throw new Error('A public deployment requires an HTTPS PUBLIC_ORIGIN.');
}
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const DB = openDatabase(dbPath);

function reject(res, status, error) {
  return res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    .end(JSON.stringify({ error }));
}

function authenticatedJob(header) {
  const secret = process.env.WEEKLY_SOLVER_KEY;
  if (!secret || secret.length < 32) return false;
  const expected = Buffer.from('Bearer ' + secret);
  const supplied = Buffer.from(header || '');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

const server = createServer(async (req, res) => {
  try {
    const target = new URL(`${origin.origin}${req.url}`);
    if (!req.url.startsWith('/') || target.origin !== origin.origin) {
      return reject(res, 400, '请求地址无效。');
    }
    const method = req.method;
    // WeChat checks a root-level URL. Only serve dedicated proof files from the volume.
    if ((method === 'GET' || method === 'HEAD') && /^\/[0-9a-f]{32}\.txt$/.test(target.pathname)) {
      const proof = await readFile(resolve(verificationDir, target.pathname.slice(1)), 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      if (/^[0-9a-f]{40}$/.test(proof) && proof.length === 40) {
        return res.writeHead(200, {
          'content-type': 'text/plain; charset=utf-8',
          'content-length': proof.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff'
        }).end(method === 'HEAD' ? undefined : proof);
      }
    }
    const headers = new Headers(req.headers);
    const remote = req.socket.remoteAddress;
    const proxyIp = headers.get('x-real-ip');
    const ip = trustProxy && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)
      && proxyIp && isIP(proxyIp) ? proxyIp : remote;
    headers.delete('cf-connecting-ip');
    if (ip) headers.set('cf-connecting-ip', ip);

    let body;
    if (method !== 'GET' && method !== 'HEAD') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maxBodyBytes) {
          reject(res, 413, '请求过大。');
          req.resume();
          return;
        }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    let response;
    if (target.pathname === '/internal/weekly-optimum') {
      if (!authenticatedJob(headers.get('authorization'))) return reject(res, 403, '禁止访问。');
      let input;
      try { input = body?.length ? JSON.parse(body.toString('utf8')) : null; }
      catch { return reject(res, 400, '请求格式错误。'); }
      const now = Date.now();
      response = await weeklyJob(DB, beijingDay(now), now, method, input);
    } else {
      response = await app.fetch(new Request(target, { method, headers, body }), { DB, precompressed: true });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) reject(res, 500, '服务器暂时无法处理请求。');
    else res.destroy();
  }
});
server.listen(port, host, () => console.log(`凑个十 ${origin.origin} · ${host}:${port}`));
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => DB.close()));
}
