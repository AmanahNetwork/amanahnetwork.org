import profile from './org.profile.json';

const env = import.meta.env || {};

/**
 * @param {unknown} envVal
 * @param {string} fallback
 * @returns {string}
 */
const pick = (envVal, fallback) => {
  if (typeof envVal === 'string' && envVal.trim()) return envVal.trim();
  return fallback;
};

export const orgConfig = {
  ...profile,
  name: pick(env.VITE_ORG_NAME, profile.name || 'Charity Platform'),
  firstWord: pick(env.VITE_ORG_FIRST_WORD, profile.firstWord || 'Charity'),
  secondWord: pick(env.VITE_ORG_SECOND_WORD, profile.secondWord || 'Platform'),
  shortName: pick(env.VITE_ORG_SHORT_NAME, profile.shortName || profile.name || 'Platform'),
  tagline: pick(env.VITE_ORG_TAGLINE, profile.tagline || 'Transparent Community Aid Platform'),
  domain: pick(env.VITE_ORG_DOMAIN, profile.domain || ''),
  websiteUrl: pick(env.VITE_ORG_WEBSITE_URL, profile.websiteUrl || ''),
  currency: pick(env.VITE_ORG_CURRENCY, profile.currency || 'INR').toUpperCase(),
  currencySymbol: pick(env.VITE_ORG_CURRENCY_SYMBOL, profile.currencySymbol || '₹'),
  locale: pick(env.VITE_ORG_LOCALE, profile.locale || 'en-IN'),
  primaryColor: pick(env.VITE_ORG_PRIMARY_COLOR, profile.primaryColor || '#284D3D'),
  accentColor: pick(env.VITE_ORG_ACCENT_COLOR, profile.accentColor || '#C5A059'),
  contactEmail: pick(env.VITE_ORG_CONTACT_EMAIL, profile.contactEmail || ''),
  grievanceEmail: pick(
    env.VITE_ORG_GRIEVANCE_EMAIL,
    profile.grievanceEmail || profile.contactEmail || ''
  ),
  phone: pick(env.VITE_ORG_PHONE, profile.phone || ''),
  storagePrefix: pick(env.VITE_ORG_STORAGE_PREFIX, profile.storagePrefix || 'org_portal'),
  logoPath: pick(env.VITE_ORG_LOGO_PATH, profile.logoPath || '')
};

/** @param {number | string | null | undefined} value */
export const formatMoney = (value) =>
  `${orgConfig.currencySymbol}${Number(value || 0).toLocaleString(orgConfig.locale)}`;

export const getCookieConsentStorageKey = () => `${orgConfig.storagePrefix}_cookie_consent`;

export default orgConfig;
