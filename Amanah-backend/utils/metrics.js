import logger from './logger.js';

/**
 * Emits structured business & SLO metrics over pino JSON logs.
 * Zero extra vendor deps; parseable directly in Vercel Log Drains / BetterStack / Datadog.
 * @param {string} name
 * @param {number} [value]
 * @param {Record<string, unknown>} [labels]
 * @param {string | null} [requestId]
 */
export function recordMetric(name, value = 1, labels = {}, requestId = null) {
  logger.info(
    {
      metric: String(name),
      value: Number(value),
      labels,
      requestId: requestId || undefined
    },
    'business_metric'
  );
}
