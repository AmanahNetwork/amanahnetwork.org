import { getAllowedOrigins } from '../config/env.js';
import { getOrgConfig } from '../config/orgConfig.js';
import { sanitizeNoSqlInPlace } from '../utils/security.js';
import logger from '../utils/logger.js';

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {NextFunction} next
 */
export const botProtection = (req, res, next) => {
  if (req.body && req.body._hp_website) {
    logger.warn({ ip: req.ip }, 'Bot honeypot triggered');
    return res.status(400).json({ error: 'Automated submission rejected.' });
  }
  const ua = String(req.headers['user-agent'] || '');
  if (!ua || /curl|wget|scrapy|python-requests|sqlmap|nikto/i.test(ua)) {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'Request blocked by security policy.' });
    }
  }
  next();
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {NextFunction} next
 */
export const nosqlSanitizer = (req, res, next) => {
  try {
    if (req.body && typeof req.body === 'object') sanitizeNoSqlInPlace(req.body);
    if (req.params && typeof req.params === 'object') sanitizeNoSqlInPlace(req.params);
    if (req.query && typeof req.query === 'object') sanitizeNoSqlInPlace(req.query);
  } catch {
    // Graceful continuation
  }
  next();
};

/**
 * @param {HttpRequest} req
 * @param {HttpResponse} res
 * @param {NextFunction} next
 */
export const httpsRedirect = (req, res, next) => {
  if (process.env.NODE_ENV !== 'production') return next();
  if (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
    const rawHost = String(req.headers.host || '')
      .split(':')[0]
      .toLowerCase();
    const allowedHosts = new Set(
      getAllowedOrigins()
        .map((origin) => {
          if (!origin) return '';
          try {
            return new URL(origin).hostname.toLowerCase();
          } catch {
            return '';
          }
        })
        .filter(Boolean)
    );
    const allowedDomainPattern = getOrgConfig().buildAllowedDomainPattern();
    const isAllowedHost =
      allowedHosts.has(rawHost) ||
      rawHost.endsWith('.vercel.app') ||
      Boolean(allowedDomainPattern && allowedDomainPattern.test(`https://${rawHost}`));

    if (!isAllowedHost) {
      return res.status(400).json({ error: 'Invalid Host header.' });
    }
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }
  next();
};
