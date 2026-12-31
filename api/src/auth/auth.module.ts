import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthGuard, RequestUserInterceptor } from './auth.guard';
import { AuthService } from './auth.service';
import { RateLimiter } from './rate-limiter';

@Module({
  controllers: [AuthController],
  providers: [AuthService, RateLimiter, { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_INTERCEPTOR, useClass: RequestUserInterceptor }],
  exports: [AuthService],
})
export class AuthModule {}
