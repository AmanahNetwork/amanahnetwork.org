/**
 * Zero-browser static SEO HTML generator wired into `npm run build`.
 * Guarantees every Vercel production build emits per-route HTML (`dist/<route>/index.html`)
 * with route-specific <title>, meta description, canonical, Open Graph, and JSON-LD tags
 * even when headless Chromium is not available in the build container.
 * In CI (e2e job), `scripts/prerender.mjs` upgrades these files with full Chromium-rendered DOM.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
const profile = JSON.parse(fs.readFileSync(path.join(root, 'src/config/org.profile.json'), 'utf8'));
const baseUrl = String(process.env.SITE_URL || profile.websiteUrl || '').replace(/\/$/, '');
const orgName = String(profile.name || 'Community Aid Network');
const tagline = String(profile.tagline || 'Transparent community-driven aid and sponsorship platform.');
const logoPath = String(profile.logoPath || '');

const escapeHtml = (str) =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const ROUTES = [
  { path: '/', title: orgName, description: tagline },
  { path: '/donate', title: `Donate | ${orgName}`, description: `Support ${orgName} transparently via OTP-verified checkout.` },
  { path: '/request-aid', title: `Request Aid | ${orgName}`, description: `Submit an aid allocation proposal to ${orgName}.` },
  { path: '/vision', title: `Vision & Mission | ${orgName}`, description: String(profile.vision?.subtitle || tagline) },
  { path: '/council', title: `Leadership Council | ${orgName}`, description: `Meet the leadership team guiding ${orgName}.` },
  { path: '/associates', title: `Associates | ${orgName}`, description: `Partner organizations and associates working with ${orgName}.` },
  { path: '/timeline', title: `Timeline | ${orgName}`, description: `Milestones and history of ${orgName}.` },
  { path: '/contact', title: `Contact | ${orgName}`, description: `Get in touch with ${orgName}.` },
  { path: '/privacy', title: `Privacy Policy | ${orgName}`, description: `Privacy notice and data rights information for ${orgName}.` },
  { path: '/terms', title: `Terms & Conditions | ${orgName}`, description: `Terms of use for ${orgName}.` }
];

const template = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');

for (const route of ROUTES) {
  const canonicalUrl = baseUrl ? `${baseUrl}${route.path}` : '';
  const ogImage = baseUrl && logoPath ? `${baseUrl}${logoPath}` : '';
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: orgName,
    url: baseUrl || undefined,
    logo: ogImage || undefined,
    potentialAction: { '@type': 'DonateAction', target: baseUrl ? `${baseUrl}/donate` : '/donate' }
  }).replace(/</g, '\\u003c');

  const safeTitle = escapeHtml(route.title);
  const safeDesc = escapeHtml(route.description);
  const headAdditions = [
    canonicalUrl ? `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />` : '',
    canonicalUrl ? `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />` : '',
    ogImage ? `<meta property="og:image" content="${escapeHtml(ogImage)}" />` : '',
    `<script id="org-jsonld" type="application/ld+json">${jsonLd}</script>`
  ]
    .filter(Boolean)
    .join('\n  ');

  const html = template
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[\s\S]*?"\s*\/?>/i,
      `<meta name="description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[\s\S]*?"\s*\/?>/i,
      `<meta property="og:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[\s\S]*?"\s*\/?>/i,
      `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace('</head>', `  ${headAdditions}\n</head>`);

  const outPath =
    route.path === '/'
      ? path.join(distDir, 'index.html')
      : path.join(distDir, route.path.slice(1), 'index.html');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, 'utf8');
  console.log(`[seo-html] ${route.path} -> ${path.relative(distDir, outPath)}`);
}
