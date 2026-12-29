/**
 * Verifies per-route HTML files exist in dist/ with canonical and Organization JSON-LD tags.
 * Pass `--require-main` after Playwright Chromium prerendering to assert full <main> DOM output.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');
const requireMain = process.argv.includes('--require-main');
const PUBLIC_ROUTES = [
  '/', '/donate', '/request-aid', '/vision', '/council',
  '/associates', '/timeline', '/contact', '/privacy', '/terms'
];

const failures = [];
for (const route of PUBLIC_ROUTES) {
  const filePath =
    route === '/'
      ? path.join(distDir, 'index.html')
      : path.join(distDir, route.slice(1), 'index.html');
  if (!fs.existsSync(filePath)) {
    failures.push(`${route}: missing ${path.relative(distDir, filePath)}`);
    continue;
  }
  const html = fs.readFileSync(filePath, 'utf8');
  if (!html.includes('rel="canonical"')) failures.push(`${route}: missing canonical link`);
  if (!html.includes('id="org-jsonld"')) failures.push(`${route}: missing #org-jsonld`);
  if (!html.includes('"@type":"Organization"') && !html.includes('"@type": "Organization"')) {
    failures.push(`${route}: missing Organization schema`);
  }
  if (requireMain && !/<main[\s>]/i.test(html)) {
    failures.push(`${route}: missing prerendered <main> element`);
  }
}

if (failures.length > 0) {
  console.error(`Prerender verification FAILED (${failures.length}):\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `Prerender verification PASSED: ${PUBLIC_ROUTES.length}/${PUBLIC_ROUTES.length} routes${requireMain ? ' (with <main> DOM)' : ''}.`
);
