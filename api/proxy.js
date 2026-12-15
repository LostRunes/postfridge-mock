// Vercel function: forwards /pf-api/... to the PostFridge backend.
// vercel.json rewrites /pf-api/<path> to /api/proxy?__p=<path>, keeping the
// original query string. Because the browser only talks to this site, the
// backend's CORS allowlist doesn't come into play.
const API = 'https://blogpostbackend-pzgx.onrender.com';
const FORWARD = ['authorization', 'content-type', 'accept'];
const MAX_BODY = 2 * 1024 * 1024;

const json = (status, message) =>
  new Response(JSON.stringify({ message }), { status, headers: { 'Content-Type': 'application/json' } });

async function handle(request) {
  const url = new URL(request.url);
  const path = (url.searchParams.get('__p') || '').replace(/^\/+/, '');
  url.searchParams.delete('__p');
  const target = new URL(`${API}/${path}${url.search}`);
  if (target.origin !== API) return json(400, 'Bad path');

  const headers = {};
  for (const h of FORWARD) { const v = request.headers.get(h); if (v) headers[h] = v; }
  let body;
  if (!['GET', 'HEAD'].includes(request.method)) {
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_BODY) return json(413, 'Request too large');
  }
  try {
    const up = await fetch(target, { method: request.method, headers, body, redirect: 'manual' });
    const noBody = [204, 205, 304].includes(up.status) || request.method === 'HEAD';
    return new Response(noBody ? null : await up.arrayBuffer(), {
      status: up.status,
      headers: { 'Content-Type': up.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store' },
    });
  } catch {
    return json(502, 'Could not reach the PostFridge server');
  }
}

export const GET = handle, POST = handle, PUT = handle, PATCH = handle, DELETE = handle, HEAD = handle;
