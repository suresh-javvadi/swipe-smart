import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Stand-in for an auth-derived "current user" until Phase 1's "Login
 * (last)" milestone exists (see CLAUDE.md). SwipeSmart is single-user
 * pre-login: exactly one User row is ensured to exist, and every
 * ownership check in every module uses its id as if it had come from an
 * authenticated session. When real login is built, only this service's
 * body changes (read the session/JWT instead) -- every call site that
 * does `await this.currentUser.getCurrentUserId()` stays the same.
 */
@Injectable()
export class CurrentUserService {
  private cachedUserId: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async getCurrentUserId(): Promise<string> {
    if (this.cachedUserId) return this.cachedUserId;
    const existing = await this.prisma.user.findFirst({ orderBy: { createdAt: 'asc' } });
    const user = existing ?? (await this.prisma.user.create({ data: { email: 'owner@swipesmart.local' } }));
    this.cachedUserId = user.id;
    return this.cachedUserId;
  }
}
