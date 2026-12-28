/**
 * Validates customer white-label profile JSON before building or deploying.
 * Usage: node scripts/validate-org-profile.mjs [path/to/org.profile.json]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(
  process.argv[2] || path.join(__dirname, '..', 'amanah-frontend/src/config/org.profile.json')
);

const profile = JSON.parse(fs.readFileSync(target, 'utf8'));
const errors = [];

for (const field of ['name', 'shortName', 'tagline', 'domain', 'websiteUrl', 'currency', 'currencySymbol', 'locale', 'primaryColor', 'accentColor']) {
  if (typeof profile[field] !== 'string' || !profile[field].trim()) {
    errors.push(`Missing or empty string field: ${field}`);
  }
}
if (profile.websiteUrl && !/^https:\/\//i.test(profile.websiteUrl)) {
  errors.push('websiteUrl must start with https://');
}
if (profile.currency && !/^[A-Z]{3}$/.test(profile.currency)) {
  errors.push('currency must be a 3-letter ISO-4217 uppercase code');
}
if (profile.primaryColor && !/^#[0-9a-f]{6}$/i.test(profile.primaryColor)) {
  errors.push('primaryColor must be a 6-digit hex color');
}
if (profile.accentColor && !/^#[0-9a-f]{6}$/i.test(profile.accentColor)) {
  errors.push('accentColor must be a 6-digit hex color');
}

if (errors.length > 0) {
  console.error(`Invalid org profile (${target}):`, errors);
  process.exitCode = 1;
} else {
  console.log(`Org profile valid: ${profile.name} (${profile.currency}, ${profile.websiteUrl})`);
}
