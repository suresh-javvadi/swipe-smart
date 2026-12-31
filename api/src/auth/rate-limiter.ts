import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const MAX_KEYS = 10_000;

/** Counts attempts in memory, so it resets on restart and is per process. */
@Injectable()
export class RateLimiter {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  /** Counts this attempt and refuses it once `key` has used up its `limit` for the window. */
  hit(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    if (this.attempts.size >= MAX_KEYS) {
      for (const [k, entry] of this.attempts) if (entry.resetAt <= now) this.attempts.delete(k);
    }
    const current = this.attempts.get(key);
    const entry = current && current.resetAt > now ? current : { count: 0, resetAt: now + windowMs };
    entry.count += 1;
    this.attempts.set(key, entry);
    if (entry.count > limit) {
      throw new HttpException('Too many attempts. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  clear(key: string): void {
    this.attempts.delete(key);
  }
}
