import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { GLOBAL_CONSTANTS } from '../constants/global';

// The API only returns JSON, so it can use a very strict Content-Security-Policy.
// Swagger UI is an HTML page with inline scripts and gets helmet's default CSP instead.
const apiCsp = helmet.contentSecurityPolicy({
  useDefaults: false,
  directives: { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"] },
});
const docsCsp = helmet.contentSecurityPolicy();

export function setHeaders(app: INestApplication): void {
  const docsPrefix = `/${GLOBAL_CONSTANTS.swaggerPath}`;
  app.use(
    helmet({
      contentSecurityPolicy: false,
      hsts: { maxAge: 31_536_000, includeSubDomains: true },
      referrerPolicy: { policy: 'no-referrer' },
      frameguard: { action: 'deny' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
    (req: Request, res: Response, next: NextFunction) =>
      req.path.startsWith(docsPrefix) ? docsCsp(req, res, next) : apiCsp(req, res, next),
    (req: Request, res: Response, next: NextFunction) => {
      // API answers are per-user and live: no browser or CDN caching.
      if (!req.path.startsWith(docsPrefix)) res.setHeader('Cache-Control', 'no-store');
      next();
    },
  );
}
