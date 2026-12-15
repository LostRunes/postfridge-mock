// Vercel function behind /pf-config.js: tells the page to use the /pf-api proxy.
export function GET() {
  return new Response('window.PF_BASE = "/pf-api";\n', {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
}
