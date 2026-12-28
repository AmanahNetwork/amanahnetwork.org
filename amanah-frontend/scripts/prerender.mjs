/**
 * Post-build Playwright prerender script (approved Step 0 Decision 1).
 * Serves dist/, renders each public route in headless Chromium, and writes static HTML
 * snapshots (with SeoHead meta tags, canonical link, and JSON-LD) to dist/<route>/index.html.
 *
 * Usage:
 *   npm run build && node scripts/prerender.mjs
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');
const PUBLIC_ROUTES = ['/', '/donate', '/request-aid', '/vision', '/council', '/associates', '/timeline', '/contact', '/privacy', '/terms'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.json': 'application/json'
};

const buildAssetMap = (rootDir) => {
  const map = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else {
        const relUrl = `/${path.relative(rootDir, fullPath).split(path.sep).join('/')}`;
        map.set(relUrl, fullPath);
      }
    }
  };
  walk(rootDir);
  return map;
};

const assetMap = buildAssetMap(distDir);
const indexHtmlPath = assetMap.get('/index.html') || path.join(distDir, 'index.html');

const server = http.createServer((req, res) => {
  const rawPath = (req.url || '/').split('?')[0];
  const filePath = assetMap.get(rawPath) || indexHtmlPath;
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
let browser;

try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  for (const route of PUBLIC_ROUTES) {
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('main');
    const html = await page.content();
    const outPath = route === '/' ? path.join(distDir, 'index.html') : path.join(distDir, route.slice(1), 'index.html');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, html, 'utf8');
    console.log(`[prerender] ${route} -> ${path.relative(distDir, outPath)}`);
  }
} finally {
  await browser?.close();
  server.close();
}
