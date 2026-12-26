import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const project = new URL('../', import.meta.url);
const dist = new URL('dist/', project);
const output = new URL('server/', dist);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await mkdir(new URL('.openai/', dist), { recursive: true });
await cp(new URL('.openai/hosting.json', project), new URL('.openai/hosting.json', dist));

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/assets/icon-192.png': ['assets/icon-192.png', 'image/png', true],
  '/assets/icon-512.png': ['assets/icon-512.png', 'image/png', true],
  '/assets/icon-maskable.png': ['assets/icon-maskable.png', 'image/png', true],
  '/assets/apple-touch-icon.png': ['assets/apple-touch-icon.png', 'image/png', true],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/engine.js': ['engine.js', 'application/javascript; charset=utf-8'],
  '/progress.js': ['progress.js', 'application/javascript; charset=utf-8'],
  '/extras.js': ['extras.js', 'application/javascript; charset=utf-8'],
  '/records.js': ['records.js', 'application/javascript; charset=utf-8'],
  '/qr.js': ['node_modules/qrcode-generator/qrcode.js', 'application/javascript; charset=utf-8'],
  '/share.js': ['share.js', 'application/javascript; charset=utf-8'],
  '/session.js': ['session.js', 'application/javascript; charset=utf-8'],
  '/assets/lobby.avif': ['assets/lobby.avif', 'image/avif', true],
  '/assets/lobby-small.avif': ['assets/lobby-small.avif', 'image/avif', true],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
  '/assets/lobby.jpg': ['assets/lobby.jpg', 'image/jpeg', true],
  '/assets/ready.m4a': ['assets/ready.m4a', 'audio/mp4', true],
  '/assets/start.m4a': ['assets/start.m4a', 'audio/mp4', true],
  '/assets/clear.m4a': ['assets/clear.m4a', 'audio/mp4', true],
  '/assets/background.m4a': ['assets/background.m4a', 'audio/mp4', true],
  '/LICENSE': ['LICENSE', 'text/plain; charset=utf-8']
};
function asset(bytes, type, binary = false) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const body = bytes.toString(binary ? 'base64' : 'utf8');
  if (binary) return { type, hash, body, binary };
  return { type, hash, body, br: brotliCompressSync(bytes).toString('base64'), gzip: gzipSync(bytes).toString('base64') };
}
const assets = {};
for (const [path, [file, type, binary]] of Object.entries(files)) {
  if (path !== '/') assets[path] = asset(await readFile(new URL(file, project)), type, binary);
}
// Only content-addressed URLs get immutable caching. HTML is always revalidated.
const html = (await readFile(new URL('index.html', project), 'utf8'))
  .replace(/(src|srcset|href)="([^"]+)\?v=\d+"/g, (_, attr, file) =>
    attr + '="' + file + '?v=' + assets['/' + file].hash.slice(0, 16) + '"');
assets['/'] = asset(Buffer.from(html), files['/'][1]);

const entry = `import { dailyApi } from './server/daily.mjs';
import { accountApi } from './server/account.mjs';
import { practiceApi } from './server/practice.mjs';
import { adminApi } from './server/admin.mjs';
import { serveAsset } from './server/static.mjs';

const assets = ${JSON.stringify(assets)};

export default { async fetch(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path.startsWith('/api/admin/')) return await adminApi(request, env);
    if (path.startsWith('/api/account/')) return await accountApi(request, env);
    if (path === '/api/practice' || path.startsWith('/api/practice/')) return await practiceApi(request, env);
    if (path.startsWith('/api/')) return await dailyApi(request, env);
    const asset = Object.hasOwn(assets, path) ? assets[path] : null;
    return serveAsset(request, url, asset, env.precompressed);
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
