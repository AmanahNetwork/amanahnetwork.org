import * as Sentry from '@sentry/node';

let initialized = false;

export const initSentry = () => {
  const dsn = (process.env.SENTRY_DSN || '').trim();
  if (!dsn || initialized) return false;

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || 'development',
    sendDefaultPii: false,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0.1),
    beforeSend(event) {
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
    }
  });

  initialized = true;
  return true;
};

export const captureExceptionSafe = (err, context = {}) => {
  if (!initialized) return;
  Sentry.withScope((scope) => {
    if (context.path) scope.setTag('path', String(context.path));
    if (context.status) scope.setTag('status', String(context.status));
    Sentry.captureException(err);
  });
};

export default Sentry;
