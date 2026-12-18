import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { getAllowedOrigins } from '../config/env.js';
import { sanitizeNoSqlInPlace } from '../utils/security.js';

export const botProtection = (req, res, next) => {
  if (req.body && req.body._hp_website) {
    console.warn(`[BOT BLOCKED] Honeypot triggered from IP ${req.ip}`);
    return res.status(400).json({ error: 'Automated submission rejected.' });
  }
  const ua = req.headers['user-agent'] || '';
  if (!ua || /curl|wget|scrapy|python-requests|sqlmap|nikto/i.test(ua)) {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'Request blocked by security policy.' });
    }
  }
  next();
};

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

export const httpsRedirect = (req, res, next) => {
  if (process.env.NODE_ENV !== 'production') return next();
  if (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
    const rawHost = String(req.headers.host || '').split(':')[0].toLowerCase();
    const allowedHosts = new Set(
      getAllowedOrigins()
        .map((origin) => {
          try {
            return new URL(origin).hostname.toLowerCase();
          } catch {
            return '';
          }
        })
        .filter(Boolean)
    );
    const isAllowedHost =
      allowedHosts.has(rawHost) ||
      rawHost.endsWith('.vercel.app') ||
      rawHost === 'amanahnetwork.org' ||
      rawHost.endsWith('.amanahnetwork.org') ||
      rawHost === 'amanahnetwork.in' ||
      rawHost.endsWith('.amanahnetwork.in');

    if (!isAllowedHost) {
      return res.status(400).json({ error: 'Invalid Host header.' });
    }
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }
  next();
};

export const userAuth = async (req, res, next) => {
  let token = req.cookies?.token;
  if (!token && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
  }
  if (!token) {
    return res.status(401).json({ error: 'Access Denied. Authentication token required.' });
  }
  try {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      return res.status(500).json({ error: 'Server Configuration Error: JWT_SECRET missing' });
    }
    const decoded = jwt.verify(token, jwtSecret);
    const user = await User.findById(decoded.id).select('-verificationToken -password');
    if (!user || !user.isVerified) {
      return res.status(403).json({ error: 'Access Denied. Verified user account required.' });
    }
    if (user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) {
      return res.status(423).json({ error: 'Account is temporarily locked.' });
    }
    if (
      typeof decoded.tv === 'number' &&
      typeof user.tokenVersion === 'number' &&
      decoded.tv !== user.tokenVersion
    ) {
      return res.status(401).json({ error: 'Session has been revoked.' });
    }
    req.user = user;
    return next();
  } catch (err) {
    console.error('User Auth Verification Error:', err.message);
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
};