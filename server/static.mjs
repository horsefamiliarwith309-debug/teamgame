// Prefer Brotli on a tie. An explicit q=0 takes precedence over a wildcard.
function encodingFor(header) {
  const weights = new Map();
  for (const entry of header.toLowerCase().split(',')) {
    const [name, q = '1'] = entry.trim().split(/\s*;\s*q\s*=\s*/);
    weights.set(name, Number(q));
  }
  const fallback = weights.get('*') ?? 0;
  const br = weights.get('br') ?? fallback;
  const gzip = weights.get('gzip') ?? fallback;
  if (Math.max(br, gzip) < (weights.get('identity') ?? 0)) return null;
  if (br > 0 && br >= gzip) return 'br';
  return gzip > 0 ? 'gzip' : null;
}

// Cache only representations from the finite build manifest, never request URLs.
const decoded = new Map();
function bytes(key, base64) {
  if (!decoded.has(key)) {
    const data = typeof Buffer !== 'undefined' ? Buffer.from(base64, 'base64')
      : Uint8Array.from(atob(base64), byte => byte.charCodeAt(0));
    decoded.set(key, data);
  }
  return decoded.get(key);
}

export function serveAsset(request, url, asset, precompressed) {
  if (!asset) return new Response(null, { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const varies = precompressed && asset.br;
  const encoding = varies && encodingFor(request.headers.get('accept-encoding') || '');
  const etag = '"' + asset.hash + (encoding ? '-' + encoding : '') + '"';
  const versioned = url.pathname !== '/' && url.searchParams.get('v') === asset.hash.slice(0, 16);
  const headers = {
    'content-type': asset.type,
    'cache-control': versioned ? 'public, max-age=31536000, immutable' : asset.binary ? 'public, max-age=86400' : 'no-cache',
    etag,
    'referrer-policy': 'same-origin',
    'x-content-type-options': 'nosniff'
  };
  if (varies) headers.vary = 'Accept-Encoding';
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  if (encoding) headers['content-encoding'] = encoding;
  const body = encoding ? bytes(etag, asset[encoding]) : asset.binary ? bytes(etag, asset.body) : asset.body;
  if (typeof body !== 'string') headers['content-length'] = String(body.length);
  if (asset.type.startsWith('audio/')) {
    headers['accept-ranges'] = 'bytes';
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
    if (range && (range[1] || range[2])) {
      const last = body.length - 1;
      const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(last, Number(range[2])) : last;
      if (start > end) return new Response(null, {
        status: 416, headers: { ...headers, 'content-range': 'bytes */' + body.length, 'content-length': '0' }
      });
      headers['content-range'] = 'bytes ' + start + '-' + end + '/' + body.length;
      headers['content-length'] = String(end - start + 1);
      return new Response(request.method === 'HEAD' ? null : body.subarray(start, end + 1), { status: 206, headers });
    }
  }
  return new Response(request.method === 'HEAD' ? null : body, { headers });
}
