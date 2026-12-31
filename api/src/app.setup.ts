import { type ArgumentsHost, BadRequestException, Catch, type INestApplication, ValidationPipe } from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { allowedOrigins } from './auth/allowed-origins';

/** A JSON parser's own message quotes the text it failed on, which could be a password or the claim secret. */
@Catch()
export class HideMalformedBodyFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const isParseError = exception instanceof BadRequestException && /\bJSON\b/.test(exception.message);
    super.catch(isParseError ? new BadRequestException('The request body is not valid JSON') : exception, host);
  }
}

/** Everything about the HTTP app that main.ts and the tests must share. */
export function configureApp(app: INestApplication): void {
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
