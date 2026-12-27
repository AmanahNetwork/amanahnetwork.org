import test from 'node:test';
import assert from 'node:assert/strict';
import { getOrgConfig } from '../config/orgConfig.js';

const withEnv = (overrides, fn) => {
  const prev = {};
  for (const [k, v] of Object.entries(overrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

test('1. getOrgConfig returns org-neutral defaults with zero Amanah hardcoding', () => {
  withEnv(
    {
      ORG_NAME: undefined,
      ORG_SHORT_NAME: undefined,
      ORG_CURRENCY: undefined,
      ORG_RESERVE_ID: undefined,
      ALLOWED_ORIGIN_DOMAINS: undefined,
      GOVERNANCE_EMAIL: undefined,
      CONTACT_RECEIVER_EMAIL: undefined,
      PUBLIC_LOGO_URL: undefined,
      ORG_CONFIG_PATH: undefined
    },
    () => {
      const cfg = getOrgConfig();
      assert.equal(cfg.name.toLowerCase().includes('amanah'), false);
      assert.equal(cfg.serviceName.toLowerCase().includes('amanah'), false);
      assert.equal(cfg.currency, 'INR');
      assert.equal(cfg.reserveId, 'MAIN_INR');
      assert.deepEqual(cfg.allowedDomains, []);
      assert.equal(cfg.buildAllowedDomainPattern(), null);
    }
  );
});

test('2. getOrgConfig respects env overrides for white-label customer deployments', () => {
  withEnv(
    {
      ORG_NAME: 'Hope Foundation',
      ORG_CURRENCY: 'USD',
      ORG_CURRENCY_SYMBOL: '$',
      ALLOWED_ORIGIN_DOMAINS: 'hopefoundation.org, hope.ngo',
      ALLOW_VERCEL_PREVIEWS: 'true',
      VERCEL_PREVIEW_PREFIX: 'hope-portal'
    },
    () => {
      const cfg = getOrgConfig();
      assert.equal(cfg.name, 'Hope Foundation');
      assert.equal(cfg.currency, 'USD');
      assert.equal(cfg.currencySymbol, '$');
      assert.equal(cfg.reserveId, 'MAIN_USD');
      assert.equal(cfg.totpIssuer, 'Hope Foundation Vault');
      const domainRx = cfg.buildAllowedDomainPattern();
      assert.equal(domainRx.test('https://www.hopefoundation.org'), true);
      assert.equal(domainRx.test('https://hope.ngo'), true);
      assert.equal(domainRx.test('https://evil.example.com'), false);
      const previewRx = cfg.buildPreviewOriginPattern();
      assert.equal(previewRx.test('https://hope-portal-abc123.vercel.app'), true);
      assert.equal(previewRx.test('https://other-app-abc123.vercel.app'), false);
    }
  );
});

test('3. buildPreviewOriginPattern returns null when ALLOW_VERCEL_PREVIEWS is not true', () => {
  withEnv({ ALLOW_VERCEL_PREVIEWS: 'false', VERCEL_PREVIEW_PREFIX: 'hope-portal' }, () => {
    const cfg = getOrgConfig();
    assert.equal(cfg.buildPreviewOriginPattern(), null);
  });
});

test('4. formatDateTime formats UTC timestamps in configured ORG_TIMEZONE (default Asia/Kolkata)', () => {
  withEnv({ ORG_LOCALE: 'en-IN', ORG_TIMEZONE: undefined }, () => {
    const cfg = getOrgConfig();
    assert.equal(cfg.timeZone, 'Asia/Kolkata');
    const formatted = cfg.formatDateTime('2026-12-27T10:00:00.000Z');
    assert.match(formatted, /3:30:00/i);
    assert.match(formatted, /IST/i);
  });

  withEnv({ ORG_LOCALE: 'en-IN', ORG_TIMEZONE: 'UTC' }, () => {
    const cfg = getOrgConfig();
    const formatted = cfg.formatDateTime('2026-12-27T10:00:00.000Z');
    assert.match(formatted, /10:00:00/i);
    assert.match(formatted, /UTC/i);
  });
});
