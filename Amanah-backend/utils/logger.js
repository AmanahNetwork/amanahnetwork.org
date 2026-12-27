import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: {
    paths: [
      'email',
      'donorEmail',
      'actorEmail',
      'recipientEmail',
      'senderEmail',
      'to',
      'replyTo',
      'password',
      'newPassword',
      'token',
      'stepUpToken',
      'verificationToken',
      'resetToken',
      'otp',
      'totpCode',
      'accountNumber',
      'account_number',
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-governance-key"]',
      'req.headers["x-admin-key"]',
      '*.email',
      '*.donorEmail',
      '*.actorEmail',
      '*.password',
      '*.token',
      '*.otp',
      '*.accountNumber'
    ],
    censor: '[REDACTED]'
  },
  base: {
    service: process.env.SERVICE_NAME || 'aid-platform-backend',
    env: process.env.NODE_ENV || 'development'
  }
});

export default logger;
