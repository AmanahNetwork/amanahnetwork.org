import * as Sentry from '@sentry/node';

let initialized = false;

/**
 * @param {unknown} raw
 * @returns {number}
 */
const parseSampleRate = (raw) => {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.1;
};

/**
 * @param {import('@sentry/node').ErrorEvent} event
 * @returns {import('@sentry/node').ErrorEvent}
 */
const stripSensitiveRequestData = (event) => {
  if (event.request?.headers) {
    delete event.request.headers.authorization;
    delete event.request.headers.cookie;
    delete event.request.headers['x-governance-key'];
    delete event.request.headers['x-admin-key'];
  }
  if (event.request?.cookies) {
    delete event.request.cookies;
  }
  return event;
};

export const buildSentryOptions = (env = process.env) => {
  const dsn = (env.SENTRY_DSN || '').trim();
  const environment = (env.SENTRY_ENV || env.VERCEL_ENV || env.NODE_ENV || 'development').trim();
  const release = (env.SENTRY_RELEASE || env.VERCEL_GIT_COMMIT_SHA || '').trim();

  return {
    dsn,
    environment,
    ...(release ? { release } : {}),
    sendDefaultPii: false,
    tracesSampleRate: parseSampleRate(env.SENTRY_TRACES_SAMPLE_RATE),
    beforeSend: stripSensitiveRequestData
  };
};

export const initSentry = () => {
  const options = buildSentryOptions(process.env);
  if (!options.dsn || initialized) return false;

  Sentry.init(options);

  initialized = true;
  return true;
};

/**
 * @param {unknown} err
 * @param {{ path?: string, status?: number | string }} [context]
 */
export const captureExceptionSafe = (err, context = {}) => {
  if (!initialized) return;
  Sentry.withScope((scope) => {
    if (context.path) scope.setTag('path', String(context.path));
    if (context.status) scope.setTag('status', String(context.status));
    Sentry.captureException(err);
  });
};
