import { type ArgumentsHost, BadRequestException, Catch, type INestApplication, ValidationPipe } from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { join } from 'node:path';
import { allowedOrigins } from './auth/allowed-origins';

/** A JSON parser's own message quotes the text it failed on, which could be a password or the claim secret. */
@Catch()
export class HideMalformedBodyFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const isParseError = exception instanceof BadRequestException && /\bJSON\b/.test(exception.message);
    super.catch(isParseError ? new BadRequestException('The request body is not valid JSON') : exception, host);
  }
}

// A new outside font, script or API must be added to the Content-Security-Policy.
const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

function serveWebApp(app: NestExpressApplication, dir: string): void {
  const assets = join(dir, 'assets');
  app.useStaticAssets(dir, {
    // Files in assets/ get a new name whenever they change. Everything else
    // (index.html, the service worker) must be checked each time, or an update
    // would not reach the browser.
    setHeaders: (res: Response, path: string) => {
      res.setHeader('Cache-Control', path.startsWith(assets) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}

/** Everything about the HTTP app that main.ts and the tests must share. */
export function configureApp(app: INestApplication): void {
  const http = app as NestExpressApplication;
  // Behind the server's own web proxy every request comes from the proxy, so the
  // login limits would count all visitors as one. "true" trusts exactly one proxy,
  // a number that many: too high lets visitors make up an address, so only count
  // proxies that every request really passes.
  const proxies = process.env.TRUST_PROXY === 'true' ? 1 : Number(process.env.TRUST_PROXY ?? 0);
  if (proxies > 0) http.set('trust proxy', proxies);
  http.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.set(SECURITY_HEADERS);
    next();
  });
  // The built web app, where no separate web server serves it. Comes before the
  // no-store rule below, which is for the API's answers.
  if (process.env.WEB_DIST) serveWebApp(http, process.env.WEB_DIST);
  // whitelist + forbidNonWhitelisted: a property no DTO declares (such as a
  // userId) is refused, not ignored.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new HideMalformedBodyFilter(app.get(HttpAdapterHost).httpAdapter));
  // Responses hold one user's financial data; no browser or proxy may keep them.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableCors({ origin: allowedOrigins() });
  app.setGlobalPrefix('api');
}
