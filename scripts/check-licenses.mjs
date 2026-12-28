/**
 * License allowlist check across root, Amanah-backend, and amanah-frontend production dependencies.
 * Allowed: permissive licenses + MPL-2.0 (weak file-level copyleft, unmodified lightningcss via Tailwind v4).
 * Fails with exit code 1 if any disallowed license (e.g. GPL/AGPL/SSPL) appears.
 */
import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'Apache-2.0',
  'Apache*',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'Unlicense',
  'CC0-1.0',
  '0BSD',
  'MPL-2.0',
  'Python-2.0',
  'CC-BY-4.0',
  'UNLICENSED'
]);

const isAllowedLicense = (license) => {
  const raw = String(license || '').trim();
  if (!raw) return false;
  if (ALLOWED.has(raw)) return true;
  // Support SPDX OR expressions like "(MIT OR Apache-2.0)"
  if (raw.includes(' OR ')) {
    const cleaned = raw
      .replace(/[()]/g, '')
      .split(' OR ')
      .map((s) => s.trim());
    return cleaned.some((part) => ALLOWED.has(part));
  }
  return false;
};

const targets = ['.', 'Amanah-backend', 'amanah-frontend'];
let failed = false;

for (const rel of targets) {
  const cwd = path.join(rootDir, rel);
  const cmd = process.platform === 'win32' ? 'cmd.exe' : 'npx';
  const args =
    process.platform === 'win32'
      ? ['/d', '/s', '/c', 'npx', 'license-checker', '--production', '--json']
      : ['license-checker', '--production', '--json'];
  const raw = execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const data = JSON.parse(raw);
  const bad = [];
  const counts = {};
  for (const [pkg, meta] of Object.entries(data)) {
    const lic = Array.isArray(meta.licenses) ? meta.licenses.join(' OR ') : meta.licenses;
    counts[lic] = (counts[lic] || 0) + 1;
    if (!isAllowedLicense(lic)) {
      bad.push({ pkg, license: lic });
    }
  }
  console.log(
    `[${rel}] checked ${Object.keys(data).length} production packages:`,
    JSON.stringify(counts)
  );
  if (bad.length > 0) {
    failed = true;
    console.error(`[${rel}] DISALLOWED LICENSES:`, JSON.stringify(bad, null, 2));
  }
}

if (failed) {
  process.exitCode = 1;
} else {
  console.log('License allowlist check PASSED across all packages.');
}
