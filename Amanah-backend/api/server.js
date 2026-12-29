import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { getAllowedOrigins, getSecretTransferPath, validateStartupEnv } from '../config/env.js';
import { connectDB, isMongoCircuitOpen } from '../config/db.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { dbGuard } from '../middleware/dbGuard.js';
import { serverTimingMiddleware } from '../middleware/serverTiming.js';
import { httpsRedirect, nosqlSanitizer } from '../middleware/security.js';
import { createCsrfProtection, issueCsrfToken } from '../middleware/csrf.js';
import { apiLimiter, healthLimiter } from '../middleware/rateLimiters.js';
import { withTimeout } from '../services/resilience.js';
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
import { verifyRequiredUniqueIndexes } from '../utils/indexHealth.js';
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
app.use(serverTimingMiddleware);

const orgConfig = getOrgConfig();
const allowedOrigins = new Set(getAllowedOrigins());
const allowedDomainPattern = orgConfig.buildAllowedDomainPattern();
const previewOriginPattern = orgConfig.buildPreviewOriginPattern();

/** @param {string | undefined} origin */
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
      const err = /** @type {Error & { status?: number }} */ (new Error('Not allowed by CORS'));
      err.status = 403;
      return callback(err);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['X-CSRF-Token'],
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
app.use(createCsrfProtection({ isAllowedOrigin }));

// Issue a double-submit CSRF cookie + header/body token for browser clients
app.get('/api/csrf-token', apiLimiter, (req, res) => {
  const csrfToken = issueCsrfToken(req, res);
  return res.status(200).json({ csrfToken });
});
app.use(webhookRoutes);
app.use(express.json({ limit: '10kb' }));
app.use(nosqlSanitizer);

const secretTransferPath = getSecretTransferPath();

app.use(dbGuard);
app.use(authRoutes);
app.use(paymentRoutes);
app.use(contactRoutes);
app.use(adminRoutes);
app.use(disbursementRoutes);
app.use(jobRoutes);
app.use(privacyRoutes);
app.use(createTransferRouter(secretTransferPath));

app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const dbState = mongoose.connection.readyState;
  /** @type {Record<number, string>} */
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

/**
 * @param {boolean} dbReady
 * @param {{ ok: boolean, missing: string[] }} indexCheck
 */
const getIndexCheckStatus = (dbReady, indexCheck) => {
  if (!dbReady) return 'skipped';
  return indexCheck.ok ? 'ok' : 'missing';
};

const isRedisConfigured = () =>
  Boolean(
    (process.env.UPSTASH_REDIS_REST_URL || '').trim() &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()
  );

const READY_TIMEOUT_MS = 2500;

/** @param {string | undefined} requestId */
const ensureDbConnectedForReady = async (requestId) => {
  if (
    mongoose.connection.readyState === 1 ||
    !(process.env.MONGO_URI || '').trim() ||
    isMongoCircuitOpen()
  ) {
    return;
  }
  try {
    await connectDB();
  } catch (err) {
    logger.warn(
      { requestId, err: err instanceof Error ? err.message : String(err) },
      'Readiness DB connect attempt failed'
    );
  }
};

/** @param {string | undefined} requestId */
const evaluateReadiness = async (requestId) => {
  try {
    return await withTimeout(
      async () => {
        await ensureDbConnectedForReady(requestId);
        const dbReady = mongoose.connection.readyState === 1;
        const indexCheck = dbReady
          ? await verifyRequiredUniqueIndexes()
          : { ok: false, missing: [] };
        return { dbReady, indexCheck, timedOut: false };
      },
      READY_TIMEOUT_MS,
      'readiness check'
    );
  } catch (err) {
    logger.warn(
      { requestId, err: err instanceof Error ? err.message : String(err) },
      'Readiness check exceeded timeout'
    );
    return { dbReady: false, indexCheck: { ok: false, missing: [] }, timedOut: true };
  }
};

app.get('/api/ready', healthLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { dbReady, indexCheck } = await evaluateReadiness(req.id);
  const ok = dbReady && indexCheck.ok;
  if (!ok) {
    res.setHeader('Retry-After', '5');
  }
  const missingInfo = dbReady && !indexCheck.ok ? { missingIndexes: indexCheck.missing } : {};
  return res.status(ok ? 200 : 503).json({
    ready: ok,
    checks: {
      database: dbReady ? 'ok' : 'not_connected',
      indexes: getIndexCheckStatus(dbReady, indexCheck),
      ...missingInfo,
      redis: isRedisConfigured() ? 'configured' : 'not_configured'
    },
    requestId: req.id
  });
});

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
  res.send(`${orgConfig.name} API is running. Use /api/ for endpoints.`);
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not Found' }));

/**
 * @param {unknown} err
 * @param {{ status?: number, statusCode?: number, type?: string } | null | undefined} errObj
 * @param {number} rawStatus
 */
const isMalformedJsonError = (err, errObj, rawStatus) =>
  err instanceof SyntaxError && rawStatus === 400 && errObj?.type === 'entity.parse.failed';

/**
 * @param {{ status?: number, statusCode?: number, type?: string } | null | undefined} errObj
 * @param {number} rawStatus
 */
const isPayloadTooLargeError = (errObj, rawStatus) =>
  errObj?.type === 'entity.too.large' || rawStatus === 413;

/** @param {{ status?: number, statusCode?: number, message?: string } | null | undefined} errObj */
const readErrorMeta = (errObj) => ({
  rawStatus: Number(errObj?.status || errObj?.statusCode || 500),
  rawMessage: errObj?.message || 'Internal Server Error'
});

/** @param {unknown} err */
const normalizeApiError = (err) => {
  const errObj =
    /** @type {{ status?: number, statusCode?: number, type?: string, message?: string } | null | undefined} */ (
      err
    );
  const { rawStatus, rawMessage } = readErrorMeta(errObj);
  if (isMalformedJsonError(err, errObj, rawStatus)) {
    return { status: 400, rawMessage, clientMessage: 'Invalid JSON payload.' };
  }
  if (isPayloadTooLargeError(errObj, rawStatus)) {
    return { status: 413, rawMessage, clientMessage: 'Request payload is too large.' };
  }
  const redact = process.env.NODE_ENV === 'production' && rawStatus >= 500;
  return {
    status: rawStatus,
    rawMessage,
    clientMessage: redact ? 'Internal Server Error' : rawMessage
  };
};

/** @type {ErrorRequestHandler} */
const globalErrorHandler = (err, req, res, _next) => {
  const { status, rawMessage, clientMessage } = normalizeApiError(err);
  logger.error({ requestId: req.id, err: rawMessage, status, path: req.path }, 'Global API error');
  if (status >= 500) {
    captureExceptionSafe(err, { path: req.path, status });
  }
  return res.status(status).json({ error: clientMessage });
};

app.use(globalErrorHandler);

const PORT = process.env.PORT || 5000;
if (
  process.env.NODE_ENV !== 'production' &&
  process.env.NODE_ENV !== 'test' &&
  !process.env.VERCEL
) {
  app.listen(PORT, () => {
    logger.info({ port: PORT }, `${orgConfig.name} Backend Server running`);
  });
}

export default app;
