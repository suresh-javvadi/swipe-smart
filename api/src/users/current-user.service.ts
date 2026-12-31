import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, UnauthorizedException } from '@nestjs/common';

/** Holds the logged-in user's id for the length of one request. Filled only from a verified session (see auth/). */
export const requestUser = new AsyncLocalStorage<{ userId: string }>();

/**
 * The one place services get "who is asking" from. The id comes from the
 * session that AuthGuard verified, never from anything the client sent, and
 * there is no fallback user: outside a logged-in request this refuses.
 */
@Injectable()
export class CurrentUserService {
  async getCurrentUserId(): Promise<string> {
    const user = requestUser.getStore();
    if (!user) throw new UnauthorizedException('Please log in');
    return user.userId;
  }
}
