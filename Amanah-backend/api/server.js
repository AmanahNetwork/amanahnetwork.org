import 'dotenv/config';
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
import { createTransferRouter } from '../routes/transfers.js';
import logger from '../utils/logger.js';
import { captureExceptionSafe, initSentry } from '../utils/sentry.js';

if (process.env.NODE_ENV !== 'test') {
  validateStartupEnv();
  initSentry();
}

const app = express();
app.set('trust proxy', 1);

const orgConfig = getOrgConfig();
const allowedOrigins = new Set(getAllowedOrigins());
const allowedDomainPattern = orgConfig.buildAllowedDomainPattern();
const previewOriginPattern = orgConfig.buildPreviewOriginPattern();

app.use(
  cors({
    origin: (origin, callback) => {
      if (
        !origin ||
        allowedOrigins.has(origin) ||
        (allowedDomainPattern && allowedDomainPattern.test(origin)) ||
        (previewOriginPattern && previewOriginPattern.test(origin))
      ) {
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

app.use((req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    "camera=(), microphone=(), geolocation=(), payment=(self 'https://api.razorpay.com')"
  );
  next();
});

app.use(httpsRedirect);
app.use(cookieParser());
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
app.use(createTransferRouter(secretTransferPath));

app.get('/api/health', (req, res) => {
  const dbState = mongoose.connection.readyState;
  const statusMap = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  res.status(200).json({
    status: dbState === 1 ? 'healthy' : 'degraded',
    database: statusMap[dbState] || 'unknown',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development'
  });
});

app.get('/', (req, res) => {
  res.send(`${orgConfig.name} API is running. Use /api/ for endpoints.`);
});

app.use((err, req, res, next) => {
  const status = err.status || 500;
  logger.error({ err: err.message, status, path: req.path }, 'Global API error');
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