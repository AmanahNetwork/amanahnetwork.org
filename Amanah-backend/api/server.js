import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { getAllowedOrigins, getSecretTransferPath, validateStartupEnv } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { httpsRedirect, nosqlSanitizer } from '../middleware/security.js';
import authRoutes from '../routes/auth.js';
import paymentRoutes from '../routes/payments.js';
import contactRoutes from '../routes/contact.js';
import adminRoutes from '../routes/admin.js';
import webhookRoutes from '../routes/webhooks.js';
import disbursementRoutes from '../routes/disbursements.js';
import jobRoutes from '../routes/jobs.js';
import privacyRoutes from '../routes/privacy.js';
import { createTransferRouter } from '../routes/transfers.js';
import logger from '../utils/logger.js';
import { captureExceptionSafe, initSentry } from '../utils/sentry.js';

if (process.env.NODE_ENV !== 'test') {
  validateStartupEnv();
  initSentry();
}

const app = express();
app.set('trust proxy', 1);

// Attach correlation request ID to every request/response for structured tracing
app.use((req, res, next) => {
  const incoming = String(req.headers['x-request-id'] || '').trim();
  const requestId = /^[a-zA-Z0-9._-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
});

const orgConfig = getOrgConfig();
const allowedOrigins = new Set(getAllowedOrigins());
const allowedDomainPattern = orgConfig.buildAllowedDomainPattern();
const previewOriginPattern = orgConfig.buildPreviewOriginPattern();

const isAllowedOrigin = (origin) =>
  Boolean(
    origin &&
      (allowedOrigins.has(origin) ||
        (allowedDomainPattern && allowedDomainPattern.test(origin)) ||
        (previewOriginPattern && previewOriginPattern.test(origin)))
  );

// Move Helmet ahead of CORS so even 403 CORS rejections carry security headers and hide X-Powered-By
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    frameguard: { action: 'deny' },
    xContentTypeOptions: true,
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true
    },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
        styleSrc: ["'self'"],
        frameSrc: ["'self'", 'https://api.razorpay.com'],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", 'https://api.razorpay.com'],
        fontSrc: ["'self'", 'https:', 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"]
      }
    }
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || isAllowedOrigin(origin)) {
        return callback(null, true);
      }
      const err = new Error('Not allowed by CORS');
      err.status = 403;
      return callback(err);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true
  })
);

app.use((req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    "camera=(), microphone=(), geolocation=(), payment=(self 'https://api.razorpay.com')"
  );
  next();
});

app.use(httpsRedirect);
app.use(cookieParser());

// Defense-in-depth CSRF guard for cookie-authenticated state-changing browser requests
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const csrfOriginGuard = (req, res, next) => {
  if (!STATE_CHANGING_METHODS.has(req.method)) return next();
  if (req.path.startsWith('/api/webhooks/') || req.path.startsWith('/api/jobs/')) return next();

  const hasSessionCookie = Boolean(req.cookies?.token || req.cookies?.stepUpToken);
  if (!hasSessionCookie) return next();

  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  let candidateOrigin = originHeader;
  if (!candidateOrigin && refererHeader) {
    try {
      candidateOrigin = new URL(refererHeader).origin;
    } catch {
      candidateOrigin = '';
    }
  }
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();

  if (secFetchSite === 'cross-site' && !isAllowedOrigin(candidateOrigin)) {
    return res.status(403).json({ error: 'CSRF validation failed.' });
  }
  if (!candidateOrigin || !isAllowedOrigin(candidateOrigin)) {
    return res.status(403).json({ error: 'CSRF validation failed.' });
  }
  return next();
};
app.use(csrfOriginGuard);
app.use(webhookRoutes);
app.use(express.json({ limit: '10kb' }));
app.use(nosqlSanitizer);

const secretTransferPath = getSecretTransferPath();

app.use(authRoutes);
app.use(paymentRoutes);
app.use(contactRoutes);
app.use(adminRoutes);
app.use(disbursementRoutes);
app.use(jobRoutes);
app.use(privacyRoutes);
app.use(createTransferRouter(secretTransferPath));

app.get('/api/health', (req, res) => {
  const dbState = mongoose.connection.readyState;
  const statusMap = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  res.status(200).json({
    status: dbState === 1 ? 'healthy' : 'degraded',
    database: statusMap[dbState] || 'unknown',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    requestId: req.id
  });
});

app.get('/api/ready', async (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  const redisConfigured = Boolean(
    (process.env.UPSTASH_REDIS_REST_URL || '').trim() &&
      (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()
  );
  const ok = dbReady;
  return res.status(ok ? 200 : 503).json({
    ready: ok,
    checks: {
      database: dbReady ? 'ok' : 'not_connected',
      redis: redisConfigured ? 'configured' : 'not_configured'
    },
    requestId: req.id
  });
});

app.get('/', (req, res) => {
  res.send(`${orgConfig.name} API is running. Use /api/ for endpoints.`);
});

app.use((err, req, res, next) => {
  const status = err.status || 500;
  logger.error({ requestId: req.id, err: err.message, status, path: req.path }, 'Global API error');
  if (status >= 500) {
    captureExceptionSafe(err, { path: req.path, status });
  }
  const isProd = process.env.NODE_ENV === 'production';
  res.status(status).json({
    error: isProd && status >= 500 ? 'Internal Server Error' : err.message || 'Internal Server Error'
  });
});

const PORT = process.env.PORT || 5000;
if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
  app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Amanah Backend Server running');
  });
}

export default app;