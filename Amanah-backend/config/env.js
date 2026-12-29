import { getOrgConfig } from './orgConfig.js';

export const getAllowedOrigins = () => {
  const org = getOrgConfig();
  const domainOrigins = org.allowedDomains.flatMap((d) => [`https://${d}`, `https://www.${d}`]);
  return [
    ...new Set(
      [
        process.env.CLIENT_URL,
        process.env.APP_URL,
        ...domainOrigins,
        ...(process.env.NODE_ENV !== 'production'
          ? ['http://localhost:5173', 'http://localhost:5000', 'http://localhost:3000']
          : [])
      ].filter(Boolean)
    )
  ];
};

export const getSecretTransferPath = () => {
  const configured = (process.env.SECRET_TRANSFER_PATH || '').trim();
  if (!configured || !configured.startsWith('/')) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'Server Configuration Error: SECRET_TRANSFER_PATH must be configured in production.'
      );
    }
    return '/api/admin/secure-aid-fund-transfer';
  }
  return configured;
};

export const getOtpSecret = () => {
  const secret = (process.env.OTP_SECRET || process.env.JWT_SECRET || '').trim();
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'Server Configuration Error: OTP_SECRET or JWT_SECRET is required in production.'
      );
    }
    return 'dev-only-otp-secret-change-me';
  }
  return secret;
};

/** @returns {'strict' | 'lax' | 'none'} */
export const getCookieSameSite = () => {
  const configured = (process.env.COOKIE_SAMESITE || '').trim().toLowerCase();
  if (configured === 'strict' || configured === 'lax' || configured === 'none') {
    return configured;
  }
  // Same-origin via vercel.json rewrites — Lax prevents cross-site POST CSRF while preserving top-level navigations.
  // Rollback: set COOKIE_SAMESITE=none if deploying frontend & backend on different sites.
  return 'lax';
};

/**
 * @param {number} [customMaxAge]
 * @returns {CookieOptions}
 */
export const getSecureCookieOptions = (customMaxAge = 3600000) => {
  const sameSite = getCookieSameSite();
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
    sameSite,
    maxAge: customMaxAge,
    path: '/'
  };
};

export const getSystemAdminId = () => (process.env.SYSTEM_ADMIN_ID || 'system_master_admin').trim();

export const validateStartupEnv = () => {
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';
  if (isProd) {
    if (process.env.RAZORPAY_STUB_MODE === 'true') {
      throw new Error('Startup aborted — RAZORPAY_STUB_MODE cannot be enabled in production.');
    }
    if (process.env.MOCK_BANK_VERIFICATION === 'true') {
      throw new Error('Startup aborted — MOCK_BANK_VERIFICATION cannot be enabled in production.');
    }
  }
  const required = ['MONGO_URI', 'JWT_SECRET', 'CLIENT_URL'];
  if (process.env.NODE_ENV === 'production') {
    required.push(
      'APP_URL',
      'SECRET_TRANSFER_PATH',
      'RESEND_FROM_EMAIL',
      'OTP_SECRET',
      'MFA_ENCRYPTION_KEY'
    );
  }
  const missing = required.filter((k) => !(process.env[k] || '').trim());
  if (missing.length > 0) {
    throw new Error(
      `Startup aborted — missing required environment variable(s): ${missing.join(', ')}. See Amanah-backend/.env.example.`
    );
  }
};
