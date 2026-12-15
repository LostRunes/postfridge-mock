// Small server for the preview. No dependencies.
//
// It serves the site and forwards API calls: the page calls /pf-api/... on
// this same server and the server passes them on to the PostFridge backend.
// Browsers only block cross-site calls, so this works on any port, whereas
// calling the backend straight from the page only works from the few origins
// on its CORS allowlist.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const API = 'https://blogpostbackend-pzgx.onrender.com';
const PREFIX = '/pf-api';
const START_PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 2 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const PUBLIC = new Set(Object.keys(TYPES));
const FORWARD = ['authorization', 'content-type', 'accept'];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function proxy(req, res, url) {
  const target = API + url.pathname.slice(PREFIX.length) + url.search;
  const headers = {};
  for (const h of FORWARD) if (req.headers[h]) headers[h] = req.headers[h];
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  try {
    const up = await fetch(target, { method: req.method, headers, body: hasBody ? await readBody(req) : undefined, redirect: 'manual' });
    const buf = Buffer.from(await up.arrayBuffer());
    res.writeHead(up.status, { 'Content-Type': up.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  } catch (e) {
    res.writeHead(e.status || 502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: e.status ? 'Request too large' : 'Could not reach the PostFridge server' }));
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === PREFIX || url.pathname.startsWith(PREFIX + '/')) return proxy(req, res, url);
  if (url.pathname === '/pf-config.js') {
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-cache' });
    return res.end(`window.PF_BASE = ${JSON.stringify(PREFIX)};\n`);
  }
  try {
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(ROOT, path));
    // Stay inside the project folder and serve site files only.
    if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep) || !PUBLIC.has(extname(file))) throw Object.assign(new Error(), { code: 'ENOENT' });
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)], 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(e.code === 'ENOENT' ? 'Not found' : 'Server error');
  }
}

// "localhost" can mean 127.0.0.1 or ::1, so a port only counts as free when
// both are free. Otherwise move on to the next port.
function listenBoth(port) {
  const v4 = createServer(handle), v6 = createServer(handle);
  const retry = (e) => {
    for (const s of [v4, v6]) if (s.listening) s.close();
    if (e.code === 'EADDRINUSE' && port < START_PORT + 20) listenBoth(port + 1);
    else { console.error(e.message); process.exit(1); }
  };
  v4.once('error', retry).listen(port, '127.0.0.1', () => {
    v6.once('error', (e) => (e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT') ? ready(port) : retry(e))
      .listen(port, '::1', () => ready(port));
  });
}
function ready(port) {
  if (port !== START_PORT) console.log(`Port ${START_PORT} is busy, using ${port} instead.`);
  console.log(`PostFridge preview running at http://localhost:${port}`);
}
listenBoth(START_PORT);
