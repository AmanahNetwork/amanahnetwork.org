import fs from 'fs';
import path from 'path';

const readJsonIfConfigured = () => {
  const configPath = (process.env.ORG_CONFIG_PATH || '').trim();
  if (!configPath) return {};
  const resolved = path.resolve(configPath);
  const raw = fs.readFileSync(resolved, 'utf8');
  return JSON.parse(raw);
};

const parseCsv = (val) =>
  String(val || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

const escapeRegExp = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const getOrgConfig = () => {
  const fileCfg = readJsonIfConfigured();
  const orgName = (process.env.ORG_NAME || fileCfg.name || 'Charity Platform').trim();
  const orgShortName = (process.env.ORG_SHORT_NAME || fileCfg.shortName || orgName).trim();
  const tagline = (
    process.env.ORG_TAGLINE ||
    fileCfg.tagline ||
    'Transparent Community Aid Platform'
  ).trim();
  const currency = (process.env.ORG_CURRENCY || fileCfg.currency || 'INR').trim().toUpperCase();
  const currencySymbol =
    process.env.ORG_CURRENCY_SYMBOL ||
    fileCfg.currencySymbol ||
    (currency === 'INR' ? '₹' : `${currency} `);
  const reserveId = (process.env.ORG_RESERVE_ID || fileCfg.reserveId || `MAIN_${currency}`).trim();
  const locale = (process.env.ORG_LOCALE || fileCfg.locale || 'en-IN').trim();
  const timeZone = (process.env.ORG_TIMEZONE || fileCfg.timeZone || 'Asia/Kolkata').trim();
  const primaryColor = (process.env.ORG_PRIMARY_COLOR || fileCfg.primaryColor || '#284D3D').trim();
  const accentColor = (process.env.ORG_ACCENT_COLOR || fileCfg.accentColor || '#C5A059').trim();
  const logoUrl = (process.env.PUBLIC_LOGO_URL || fileCfg.logoUrl || '').trim();
  const contactEmail = (
    process.env.CONTACT_RECEIVER_EMAIL ||
    process.env.EMAIL_USER ||
    fileCfg.contactEmail ||
    ''
  ).trim();
  const governanceEmail = (
    process.env.GOVERNANCE_EMAIL ||
    fileCfg.governanceEmail ||
    contactEmail
  ).trim();
  const totpIssuer = (process.env.TOTP_ISSUER || fileCfg.totpIssuer || `${orgName} Vault`).trim();
  const serviceName = (
    process.env.SERVICE_NAME ||
    fileCfg.serviceName ||
    'aid-platform-backend'
  ).trim();
  const allowedDomains = [
    ...parseCsv(process.env.ALLOWED_ORIGIN_DOMAINS),
    ...(Array.isArray(fileCfg.allowedDomains)
      ? fileCfg.allowedDomains.map((d) => String(d).toLowerCase().trim()).filter(Boolean)
      : [])
  ];
  const vercelPreviewPrefix = (
    process.env.VERCEL_PREVIEW_PREFIX ||
    fileCfg.vercelPreviewPrefix ||
    ''
  ).trim();

  return {
    name: orgName,
    shortName: orgShortName,
    tagline,
    currency,
    currencySymbol,
    reserveId,
    locale,
    timeZone,
    primaryColor,
    accentColor,
    logoUrl,
    contactEmail,
    governanceEmail,
    totpIssuer,
    serviceName,
    allowedDomains: [...new Set(allowedDomains)],
    vercelPreviewPrefix,
    buildAllowedDomainPattern() {
      if (!this.allowedDomains.length) return null;
      const body = this.allowedDomains.map(escapeRegExp).join('|');
      return new RegExp(`^https://([a-z0-9-]+\\.)?(${body})$`, 'i');
    },
    buildPreviewOriginPattern() {
      if (process.env.ALLOW_VERCEL_PREVIEWS !== 'true') return null;
      if (this.vercelPreviewPrefix) {
        return new RegExp(
          `^https://${escapeRegExp(this.vercelPreviewPrefix)}-[a-z0-9-]+\\.vercel\\.app$`,
          'i'
        );
      }
      return /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;
    },
    formatAmount(value) {
      return Number(value || 0).toLocaleString(this.locale);
    },
    formatDateTime(value) {
      return new Date(value).toLocaleString(this.locale, {
        timeZone: this.timeZone,
        timeZoneName: 'short'
      });
    },
    formatDate(value) {
      return new Date(value).toLocaleDateString(this.locale, {
        timeZone: this.timeZone
      });
    }
  };
};

export default getOrgConfig;
