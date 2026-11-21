// Tiny static server for dist/ on localhost (the Prompt API and App Check need a secure context).
// Dev only: /appcheck-debug.json hands the App Check debug token from the untracked .env.local to the page.
// Accepts a file holding just the token, or APPCHECK_DEBUG_TOKEN=<token>. The token is never copied into dist/.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const port = Number(process.env.PORT || process.argv[2] || 5273);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

async function debugToken() {
  try {
    const raw = (await readFile('.env.local', 'utf8')).trim();
    return raw.replace(/^APPCHECK_DEBUG_TOKEN=/, '').trim();
  } catch { return ''; }
}

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path === '/appcheck-debug.json') {
    const t = await debugToken();
    res.writeHead(t ? 200 : 404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(t ? { token: t } : {}));
  }
  try {
    const file = path === '/' ? '/index.html' : path;
    const body = await readFile(join('dist', file));
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
