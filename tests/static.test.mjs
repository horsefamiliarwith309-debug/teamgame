import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { brotliCompressSync, brotliDecompressSync, gzipSync, gunzipSync } from 'node:zlib';
import { serveAsset } from '../server/static.mjs';

const body = 'const title = "凑个十";';
const asset = {
  hash: 'fedcba98765432100123', type: 'application/javascript', body,
  br: brotliCompressSync(body).toString('base64'), gzip: gzipSync(body).toString('base64')
};
const versioned = '/game.js?v=' + asset.hash.slice(0, 16);
function get(path, headers = {}, file = asset, method = 'GET', compressed = true) {
  const url = new URL(path, 'https://game.example');
  return serveAsset(new Request(url, { headers, method }), url, file, compressed);
}

test('only matching static file revisions are immutable, and compression preserves the payload', async () => {
  for (const path of ['/', '/game.js', '/game.js?v=old']) assert.equal(get(path).headers.get('cache-control'), 'no-cache');
  const tags = new Set();
  for (const [accept, expected, decode] of [
    ['br, gzip', 'br', brotliDecompressSync], ['br;q=0, *;q=1', 'gzip', gunzipSync],
    ['gzip;q=1, br;q=0.2', 'gzip', gunzipSync], ['identity', null, b => b]
  ]) {
    const headers = { 'accept-encoding': accept };
    const res = get(versioned, headers);
    assert.equal(res.headers.get('vary'), 'Accept-Encoding');
    assert.equal(res.headers.get('content-encoding'), expected);
    assert.match(res.headers.get('cache-control'), /immutable/);
    assert.equal(decode(Buffer.from(await res.arrayBuffer())).toString(), body);
    const etag = res.headers.get('etag');
    tags.add(etag);
    assert.equal(get(versioned, { ...headers, 'if-none-match': etag }).status, 304);
  }
  assert.equal(tags.size, 3);
  assert.equal(await get(versioned, { 'accept-encoding': 'br' }, asset, 'GET', false).text(), body);
});

test('audio ranges and HEAD still use original bytes', async () => {
  const file = { hash: 'audio', body: Buffer.from('0123456789').toString('base64'), type: 'audio/mp4', binary: true };
  const read = (range, method) => get('/cue.m4a', { range, 'accept-encoding': 'br' }, file, method);
  const res = read('bytes=3-6');
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), 'bytes 3-6/10');
  assert.equal(await res.text(), '3456');
  assert.equal(await read('bytes=-3').text(), '789');
  assert.equal(read('bytes=10-').status, 416);
  assert.equal(read('bytes=5-', 'HEAD').body, null);
  assert.equal(read('bytes=5-', 'HEAD').headers.get('content-length'), '5');
});

test('home screen launch uses the lobby and full-size PNG icons', () => {
  const root = new URL('../', import.meta.url);
  const html = readFileSync(new URL('index.html', root), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', root), 'utf8'));
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.name, '凑个十');
  function checkIcon(path, size) {
    const bytes = readFileSync(new URL(path.replace(/^\//, ''), root));
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
  for (const [size, purpose] of [[192, 'any'], [512, 'any'], [512, 'maskable']]) {
    const icon = manifest.icons.find(i => (i.purpose || 'any') === purpose && i.sizes === size + 'x' + size);
    assert.equal(icon.type, 'image/png');
    checkIcon(icon.src, size);
  }
  checkIcon(html.match(/rel="apple-touch-icon"[^>]+href="([^"?]+)/)[1], 180);
});
