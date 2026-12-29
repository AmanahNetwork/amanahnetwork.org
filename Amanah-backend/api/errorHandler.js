import logger from '../utils/logger.js';
import { captureExceptionSafe } from '../utils/sentry.js';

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
export const normalizeApiError = (err) => {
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
export const globalErrorHandler = (err, req, res, _next) => {
  const { status, rawMessage, clientMessage } = normalizeApiError(err);
  logger.error({ requestId: req.id, err: rawMessage, status, path: req.path }, 'Global API error');
  if (status >= 500) {
    captureExceptionSafe(err, { path: req.path, status });
  }
  return res.status(status).json({ error: clientMessage });
};
