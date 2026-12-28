/**
 * Zero-dependency local markdown relative-link checker.
 * Fails with exit code 1 if any checked markdown file links to a missing local file.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const mdFiles = [
  'README.md',
  'CONTRIBUTING.md',
  'CHANGELOG.md',
  'Amanah-backend/README.md',
  'amanah-frontend/README.md'
];

const docsDir = path.join(rootDir, 'docs');
function collectMd(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectMd(full);
    else if (entry.name.endsWith('.md')) mdFiles.push(path.relative(rootDir, full));
  }
}
collectMd(docsDir);

const linkRe = /\[[^\]]*\]\(([^)]+)\)/g;
const broken = [];
let checked = 0;

for (const rel of mdFiles) {
  const full = path.join(rootDir, rel);
  if (!fs.existsSync(full)) continue;
  const content = fs.readFileSync(full, 'utf8');
  let match;
  while ((match = linkRe.exec(content)) !== null) {
    const rawTarget = match[1].trim().split('#')[0];
    if (!rawTarget || /^(https?:|mailto:|file:|#)/i.test(rawTarget)) continue;
    checked += 1;
    const resolved = path.resolve(path.dirname(full), rawTarget);
    if (!fs.existsSync(resolved)) {
      broken.push(`${rel} -> ${rawTarget}`);
    }
  }
}

if (broken.length > 0) {
  console.error(`Broken markdown links found (${broken.length}):`);
  for (const b of broken) console.error(' -', b);
  process.exitCode = 1;
} else {
  console.log(`Link check PASSED: ${checked} relative links verified across ${mdFiles.length} markdown files.`);
}
