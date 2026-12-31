import { type CallHandler, type CanActivate, type ExecutionContext, ForbiddenException, Injectable, type NestInterceptor, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { requestUser } from '../users/current-user.service';
import { isAllowedOrigin } from './allowed-origins';
import { type AuthenticatedSession, AuthService } from './auth.service';
import { readSessionToken } from './session-cookie';
import { csrfTokenFor, safeEqual } from './tokens';

const IS_PUBLIC = 'isPublic';
/** Marks a route as reachable without logging in. Every other route is protected by default. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export type AuthenticatedRequest = Request & { session?: AuthenticatedSession };

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// NestJS concept: a guard runs before a route's handler and decides whether
// the request may continue. Registered as APP_GUARD (auth.module.ts), this one
// covers every route in the app, including ones added later.
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const isWrite = !READ_METHODS.has(req.method);

    // Browsers always say which site a write comes from, and pages can't fake it.
    if (isWrite && !isAllowedOrigin(req.headers.origin)) {
      throw new ForbiddenException('This request did not come from the SwipeSmart app');
    }
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()])) return true;

    const token = readSessionToken(req);
    const session = token ? await this.auth.authenticate(token) : null;
    if (!token || !session) throw new UnauthorizedException('Please log in');

    const csrf = req.headers['x-csrf-token'];
    if (isWrite && (typeof csrf !== 'string' || !safeEqual(csrf, csrfTokenFor(token)))) {
      throw new ForbiddenException({ message: 'Your session has changed. Please reload the page.', code: 'CSRF' });
    }

    req.session = session;
    return true;
  }
}

// NestJS concept: an interceptor wraps the handler. This one makes the user
// the guard verified available to CurrentUserService for this request only.
@Injectable()
export class RequestUserInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { session } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!session) return next.handle();
    return new Observable((subscriber) => requestUser.run({ userId: session.userId }, () => next.handle().subscribe(subscriber)));
  }
}
