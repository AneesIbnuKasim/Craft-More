import crypto from 'node:crypto';
import { AppError } from '../utils/http.js';
import { env } from '../config/env.js';

const sessionCookiePresent = (req) => (req.get('cookie') ?? '').split(';').some((value) => value.trim().startsWith('craft_more.sid='));

export const requireAuth = (req, res, next) => {
  if (!req.session?.ownerId) {
    if (env.authDiagnostics) console.info('[auth] session lookup failed', { method: req.method, path: req.path, sessionCookiePresent: sessionCookiePresent(req) });
    return next(new AppError(401, 'Authentication required', 'UNAUTHENTICATED'));
  }
  if (env.authDiagnostics) console.info('[auth] session lookup succeeded', { method: req.method, path: req.path });
  req.ownerId = req.session.ownerId;
  return next();
};

export const csrfToken = (req, res) => {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  if (env.authDiagnostics) console.info('[auth] csrf token issued', { path: req.path });
  return res.json({ csrfToken: req.session.csrfToken });
};

export const requireCsrf = (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const supplied = req.get('x-csrf-token');
  const expected = req.session?.csrfToken;
  if (!supplied || !expected || supplied.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return next(new AppError(403, 'Invalid CSRF token', 'INVALID_CSRF_TOKEN'));
  }
  return next();
};
