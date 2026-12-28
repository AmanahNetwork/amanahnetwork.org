/**
 * Generates public/sitemap.xml from src/config/org.profile.json (zero hardcoded domains).
 * Usage: node scripts/generate-seo.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const profile = JSON.parse(fs.readFileSync(path.join(root, 'src/config/org.profile.json'), 'utf8'));
const baseUrl = String(process.env.SITE_URL || profile.websiteUrl || '').replace(/\/$/, '');

const routes = [
  { path: '/', priority: '1.0', changefreq: 'weekly' },
  { path: '/donate', priority: '0.9', changefreq: 'weekly' },
  { path: '/request-aid', priority: '0.9', changefreq: 'weekly' },
  { path: '/vision', priority: '0.8', changefreq: 'monthly' },
  { path: '/council', priority: '0.8', changefreq: 'monthly' },
  { path: '/associates', priority: '0.8', changefreq: 'monthly' },
  { path: '/timeline', priority: '0.8', changefreq: 'monthly' },
  { path: '/contact', priority: '0.7', changefreq: 'monthly' },
  { path: '/terms', priority: '0.5', changefreq: 'yearly' },
  { path: '/privacy', priority: '0.5', changefreq: 'yearly' }
];

const lastmod = new Date().toISOString().slice(0, 10);
const urls = routes
  .map(
    (r) =>
      `  <url>\n    <loc>${baseUrl}${r.path}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${r.changefreq}</changefreq>\n    <priority>${r.priority}</priority>\n  </url>`
  )
  .join('\n');

const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
fs.writeFileSync(path.join(root, 'public/sitemap.xml'), xml, 'utf8');
console.log(`Generated public/sitemap.xml for ${baseUrl} (${routes.length} routes).`);
