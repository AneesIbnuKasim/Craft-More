import express from 'express';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, sessionCookieOptions } from './config/env.js';
import { authRouter } from './routes/auth.js';
import { customerRouter } from './routes/customers.js';
import { billRouter } from './routes/bills.js';
import { dashboardRouter } from './routes/dashboard.js';
import { reportRouter } from './routes/reports.js';
import { productRouter } from './routes/products.js';
import { requireAuth, requireCsrf } from './middleware/auth.js';
import { AppError, errorHandler } from './utils/http.js';

export const createApp = ({ mongoUri = env.mongoUri, sessionStore, clientOrigin = env.clientOrigin } = {}) => {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);
  app.use(helmet());
  const localCapacitorOrigins = ['http://localhost', 'https://localhost', 'capacitor://localhost'];
  const allowedOrigins = [...new Set([...(clientOrigin ? [clientOrigin] : []), ...env.corsOrigins, ...localCapacitorOrigins])];
  app.use(cors({ origin: (origin, callback) => {
    const allowed = !origin || allowedOrigins.includes(origin);
    if (env.authDiagnostics) console.info('[cors] request origin', { origin: origin ?? '(none)', allowed });
    if (allowed) return callback(null, true);
    return callback(new AppError(403, 'Origin is not allowed', 'CORS_ORIGIN_DENIED'));
  }, credentials: true }));
  app.use(express.json({ limit: '50kb' }));
  app.use(express.urlencoded({ extended: false, limit: '50kb' }));
  app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use(session({
    name: 'craft_more.sid',
    secret: env.sessionSecret,
    store: sessionStore ?? MongoStore.create({ mongoUrl: mongoUri, ttl: 60 * 60 * 24 * env.sessionTtlDays }),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: sessionCookieOptions({ secure: env.cookieSecure, sameSite: env.cookieSameSite, domain: env.cookieDomain, maxAge: 1000 * 60 * 60 * 24 * env.sessionTtlDays })
  }));
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter);
  app.use('/api', requireAuth, requireCsrf);
  app.use('/api/customers', customerRouter);
  app.use('/api/bills', billRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/reports', reportRouter);
  app.use('/api/products', productRouter);
  if (env.serveClient) {
    const clientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
    app.use(express.static(clientDist));
    app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }
  app.use((req, res, next) => next(new AppError(404, 'Route not found', 'NOT_FOUND')));
  app.use(errorHandler);
  return app;
};
