/**
 * White-label CI gate: fails if org-specific names or domains leak into runtime source code.
 * Customer-specific values belong strictly in org.profile.json / environment variables.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const BLOCKED_PATTERN = /amanahnetwork\.(in|org)|amanah\s+network/i;
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', '.stryker-tmp', '.vercel', 'tests', 'scripts', 'docs']);
const IGNORE_FILES = new Set([
  'org.profile.json',
  'org.profile.example.json',
  'package.json',
  'package-lock.json',
  'sitemap.xml',
  'robots.txt'
]);

const findings = [];

function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scan(full);
      continue;
    }
    if (IGNORE_FILES.has(entry.name)) continue;
    if (!/\.(js|jsx|mjs|ts|tsx|html|css)$/i.test(entry.name)) continue;
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (BLOCKED_PATTERN.test(line)) {
        findings.push(`${path.relative(rootDir, full)}:${idx + 1}: ${line.trim().slice(0, 120)}`);
      }
    });
  }
}

scan(path.join(rootDir, 'Amanah-backend'));
scan(path.join(rootDir, 'amanah-frontend/src'));
const indexHtmlPath = path.join(rootDir, 'amanah-frontend/index.html');
if (fs.existsSync(indexHtmlPath)) {
  fs.readFileSync(indexHtmlPath, 'utf8')
    .split(/\r?\n/)
    .forEach((line, idx) => {
      if (BLOCKED_PATTERN.test(line)) {
        findings.push(`amanah-frontend/index.html:${idx + 1}: ${line.trim().slice(0, 120)}`);
      }
    });
}

if (findings.length > 0) {
  console.error('Hardcoded org branding detected in runtime code:');
  for (const f of findings) console.error(' -', f);
  process.exitCode = 1;
} else {
  console.log('Branding check PASSED: zero hardcoded org names/domains in runtime code.');
}
