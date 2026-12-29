import fs from 'fs';
import path from 'path';

/** @returns {Record<string, unknown>} */
const readJsonIfConfigured = () => {
  const configPath = (process.env.ORG_CONFIG_PATH || '').trim();
  if (!configPath) return {};
  const resolved = path.resolve(configPath);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed config path
  const raw = fs.readFileSync(resolved, 'utf8');
  return JSON.parse(raw);
};

/** @param {unknown} val */
const parseCsv = (val) =>
  String(val || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/** @param {string} label */
const isHostnameLabel = (label) => /^[a-z0-9-]+$/i.test(label);

/**
 * @param {string} origin
 * @param {string[]} domains
 */
const matchesAllowedDomain = (origin, domains) => {
  if (typeof origin !== 'string') return false;
  const lower = origin.toLowerCase();
  if (!lower.startsWith('https://')) return false;
  const host = lower.slice(8);
  return domains.some((domain) => {
    const normalized = domain.toLowerCase();
    if (host === normalized) return true;
    if (!host.endsWith(`.${normalized}`)) return false;
    return isHostnameLabel(host.slice(0, -(normalized.length + 1)));
  });
};

/**
 * @param {string} origin
 * @param {string} prefix
 */
const matchesPreviewOrigin = (origin, prefix) => {
  if (typeof origin !== 'string') return false;
  const lower = origin.toLowerCase();
  const start = `https://${prefix.toLowerCase()}-`;
  if (!lower.startsWith(start) || !lower.endsWith('.vercel.app')) return false;
  return isHostnameLabel(lower.slice(start.length, -'.vercel.app'.length));
};

/**
 * @param {unknown} envVal
 * @param {unknown} fileVal
 * @param {string} [fallback]
 */
const pickStr = (envVal, fileVal, fallback = '') =>
  String(envVal || fileVal || fallback).trim();

/**
 * @param {unknown} envVal
 * @param {unknown} fileDomains
 */
const resolveAllowedDomains = (envVal, fileDomains) => {
  const fromFile = Array.isArray(fileDomains)
    ? fileDomains.map((d) => String(d).toLowerCase().trim()).filter(Boolean)
    : [];
  return [...new Set([...parseCsv(envVal), ...fromFile])];
};

/**
 * @param {Record<string, string | undefined>} env
 * @param {Record<string, unknown>} fileCfg
 */
const resolveCurrency = (env, fileCfg) => {
  const currency = pickStr(env.ORG_CURRENCY, fileCfg.currency, 'INR').toUpperCase();
  const defaultSymbol = currency === 'INR' ? '₹' : `${currency} `;
  return {
    currency,
    currencySymbol: env.ORG_CURRENCY_SYMBOL || String(fileCfg.currencySymbol || '') || defaultSymbol,
    reserveId: pickStr(env.ORG_RESERVE_ID, fileCfg.reserveId, `MAIN_${currency}`)
  };
};

/**
 * @param {Record<string, string | undefined>} env
 * @param {Record<string, unknown>} fileCfg
 */
const resolveEmails = (env, fileCfg) => {
  const contactEmail = pickStr(
    env.CONTACT_RECEIVER_EMAIL || env.EMAIL_USER,
    fileCfg.contactEmail,
    ''
  );
  return {
    contactEmail,
    governanceEmail: pickStr(env.GOVERNANCE_EMAIL, fileCfg.governanceEmail, contactEmail)
  };
};

export const getOrgConfig = () => {
  const env = process.env;
  const fileCfg = readJsonIfConfigured();
  const name = pickStr(env.ORG_NAME, fileCfg.name, 'Charity Platform');
  const { currency, currencySymbol, reserveId } = resolveCurrency(env, fileCfg);
  const { contactEmail, governanceEmail } = resolveEmails(env, fileCfg);

  return {
    name,
    shortName: pickStr(env.ORG_SHORT_NAME, fileCfg.shortName, name),
    tagline: pickStr(env.ORG_TAGLINE, fileCfg.tagline, 'Transparent Community Aid Platform'),
    currency,
    currencySymbol,
    reserveId,
    locale: pickStr(env.ORG_LOCALE, fileCfg.locale, 'en-IN'),
    timeZone: pickStr(env.ORG_TIMEZONE, fileCfg.timeZone, 'Asia/Kolkata'),
    primaryColor: pickStr(env.ORG_PRIMARY_COLOR, fileCfg.primaryColor, '#284D3D'),
    accentColor: pickStr(env.ORG_ACCENT_COLOR, fileCfg.accentColor, '#C5A059'),
    logoUrl: pickStr(env.PUBLIC_LOGO_URL, fileCfg.logoUrl, ''),
    contactEmail,
    governanceEmail,
    totpIssuer: pickStr(env.TOTP_ISSUER, fileCfg.totpIssuer, `${name} Vault`),
    serviceName: pickStr(env.SERVICE_NAME, fileCfg.serviceName, 'aid-platform-backend'),
    allowedDomains: resolveAllowedDomains(env.ALLOWED_ORIGIN_DOMAINS, fileCfg.allowedDomains),
    vercelPreviewPrefix: pickStr(env.VERCEL_PREVIEW_PREFIX, fileCfg.vercelPreviewPrefix, ''),
    /** @returns {{ test: (value: string) => boolean } | null} */
    buildAllowedDomainPattern() {
      if (!this.allowedDomains.length) return null;
      const domains = [...this.allowedDomains];
      return { test: (origin) => matchesAllowedDomain(origin, domains) };
    },
    /** @returns {{ test: (value: string) => boolean } | null} */
    buildPreviewOriginPattern() {
      if (process.env.ALLOW_VERCEL_PREVIEWS !== 'true') return null;
      if (this.vercelPreviewPrefix) {
        const prefix = this.vercelPreviewPrefix;
        return { test: (origin) => matchesPreviewOrigin(origin, prefix) };
      }
      return /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;
    },
    /** @param {number | string | null | undefined} value */
    formatAmount(value) {
      return Number(value || 0).toLocaleString(this.locale);
    },
    /** @param {string | number | Date} value */
    formatDateTime(value) {
      return new Date(value).toLocaleString(this.locale, {
        timeZone: this.timeZone,
        timeZoneName: 'short'
      });
    },
    /** @param {string | number | Date} value */
    formatDate(value) {
      return new Date(value).toLocaleDateString(this.locale, {
        timeZone: this.timeZone
      });
    }
  };
};
