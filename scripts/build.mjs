import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

const project = new URL('../', import.meta.url);
const dist = new URL('dist/', project);
const output = new URL('server/', dist);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await mkdir(new URL('.openai/', dist), { recursive: true });
await cp(new URL('.openai/hosting.json', project), new URL('.openai/hosting.json', dist));

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/engine.js': ['engine.js', 'application/javascript; charset=utf-8'],
  '/progress.js': ['progress.js', 'application/javascript; charset=utf-8'],
  '/extras.js': ['extras.js', 'application/javascript; charset=utf-8'],
  '/records.js': ['records.js', 'application/javascript; charset=utf-8'],
  '/qr.js': ['node_modules/qrcode-generator/qrcode.js', 'application/javascript; charset=utf-8'],
  '/share.js': ['share.js', 'application/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
  '/assets/lobby.jpg': ['assets/lobby.jpg', 'image/jpeg', true],
  '/assets/ready.m4a': ['assets/ready.m4a', 'audio/mp4', true],
  '/assets/start.m4a': ['assets/start.m4a', 'audio/mp4', true],
  '/assets/clear.m4a': ['assets/clear.m4a', 'audio/mp4', true],
  '/assets/background.m4a': ['assets/background.m4a', 'audio/mp4', true],
  '/LICENSE': ['LICENSE', 'text/plain; charset=utf-8']
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([path, [file, type, binary = false]]) => {
  const bytes = await readFile(new URL(file, project));
  const etag = '"' + createHash('sha256').update(bytes).digest('hex') + '"';
  return [path, { body: bytes.toString(binary ? 'base64' : 'utf8'), type, binary, etag }];
})));

const entry = `import { dailyApi } from './server/daily.mjs';
import { accountApi } from './server/account.mjs';
import { practiceApi } from './server/practice.mjs';
import { adminApi } from './server/admin.mjs';

const assets = ${JSON.stringify(assets)};
const decoded = new Map();

export default { async fetch(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path.startsWith('/api/admin/')) return await adminApi(request, env);
    if (path.startsWith('/api/account/')) return await accountApi(request, env);
    if (path === '/api/practice' || path.startsWith('/api/practice/')) return await practiceApi(request, env);
    if (path.startsWith('/api/')) return await dailyApi(request, env);
    const asset = Object.hasOwn(assets, path) ? assets[path] : null;
    if (!asset) return new Response(null, { status: 404 });
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    if (request.headers.get('if-none-match') === asset.etag) {
      return new Response(null, { status: 304, headers: { etag: asset.etag } });
    }
    if (asset.binary && !decoded.has(path)) {
      decoded.set(path, Uint8Array.from(atob(asset.body), byte => byte.charCodeAt(0)));
    }
    const body = asset.binary ? decoded.get(path) : asset.body;
    const headers = {
      'content-type': asset.type,
      'cache-control': asset.binary ? 'public, max-age=86400' : 'no-cache',
      etag: asset.etag,
      'referrer-policy': 'same-origin',
      'x-content-type-options': 'nosniff'
    };
    if (asset.type.startsWith('audio/')) {
      headers['accept-ranges'] = 'bytes';
      const range = /^bytes=(\\d*)-(\\d*)$/.exec(request.headers.get('range') || '');
      if (range && (range[1] || range[2])) {
        const last = body.length - 1;
        const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(last, Number(range[2])) : last;
        if (start > end) return new Response(null, {
          status: 416, headers: { ...headers, 'content-range': 'bytes */' + body.length }
        });
        headers['content-range'] = 'bytes ' + start + '-' + end + '/' + body.length;
        headers['content-length'] = String(end - start + 1);
        return new Response(request.method === 'HEAD' ? null : body.subarray(start, end + 1), { status: 206, headers });
      }
    }
    return new Response(request.method === 'HEAD' ? null : body, { headers });
  } catch (error) {
    console.error('Game request failed', path, error instanceof Error ? error.name : 'Error');
    return Response.json({ error: '服务器暂时无法处理请求，请稍后再试。' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
} };
`;
await build({
  stdin: { contents: entry, resolveDir: fileURLToPath(project), sourcefile: 'worker.mjs' },
  format: 'esm', platform: 'browser', bundle: true, target: 'es2022',
  outfile: fileURLToPath(new URL('index.js', output))
});
console.log('Built the game and daily challenge Worker.');
