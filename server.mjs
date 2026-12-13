// Tiny static server for the preview. No dependencies.
//
// Port 3000 matters: the PostFridge backend only accepts browser requests
// from origins on its CORS allowlist, which includes http://localhost:3000
// and http://localhost:5173. Any other port is blocked by the browser.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const PUBLIC = new Set(['.html', '.css', '.js', '.png', '.jpg', '.svg', '.ico']);

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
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
}).listen(PORT, HOST, () => {
  console.log(`PostFridge preview running at http://localhost:${PORT}`);
  if (![3000, 5173].includes(PORT)) {
    console.warn(`Heads up: the live API only allows ports 3000 and 5173, so sign-in won't work on ${PORT}.`);
  }
});
