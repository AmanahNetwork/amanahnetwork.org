export const getAllowedOrigins = () =>
  [
    process.env.CLIENT_URL,
    'https://amanahnetwork.org',
    'https://www.amanahnetwork.org',
    'https://amanahnetwork-org.vercel.app',
    'https://amanahnetwork.in',
    'https://www.amanahnetwork.in',
    'http://localhost:5173',
    'http://localhost:5000',
    'http://localhost:3000'
  ].filter(Boolean);

export const getSecretTransferPath = () => {
  const configured = (process.env.SECRET_TRANSFER_PATH || '').trim();
  if (process.env.NODE_ENV === 'production') {
    if (!configured || !configured.startsWith('/')) {
      throw new Error('Server Configuration Error: SECRET_TRANSFER_PATH must be configured in production.');
    }
    return configured;
  }
  return configured && configured.startsWith('/') ? configured : '/api/admin/secure-aid-fund-transfer';
};

export const getOtpSecret = () => {
  const secret = (process.env.OTP_SECRET || process.env.JWT_SECRET || '').trim();
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Server Configuration Error: OTP_SECRET or JWT_SECRET is required in production.');
    }
    return 'amanah-dev-only-otp-secret';
  }
  return secret;
};

export const getSecureCookieOptions = (customMaxAge = 3600000) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  maxAge: customMaxAge,
  path: '/'
});
