import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { type AuthenticatedRequest, Public } from './auth.guard';
import { AuthService, isRegistrationOpen } from './auth.service';
import { ClaimOwnerDto, LoginDto, RegisterDto } from './dto/auth.dto';
import { RateLimiter } from './rate-limiter';
import { clearSessionCookie, readSessionToken, setSessionCookie } from './session-cookie';
import { csrfTokenFor } from './tokens';

const QUARTER_HOUR = 15 * 60 * 1000;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limiter: RateLimiter,
  ) {}

  /** What the web app asks first: who is logged in here, if anyone. */
  @Public()
  @Get('session')
  async session(@Req() req: Request) {
    const token = readSessionToken(req);
    const session = token ? await this.auth.authenticate(token) : null;
    if (!token || !session) return { user: null, csrfToken: null, ownerSetupPending: await this.auth.isOwnerSetupPending(), registrationOpen: isRegistrationOpen() };
    return { user: { email: session.email }, csrfToken: csrfTokenFor(token), ownerSetupPending: false, registrationOpen: isRegistrationOpen() };
  }

  @Public()
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.limiter.hit(`register:${req.ip}`, 10, 4 * QUARTER_HOUR);
    return this.loggedIn(res, await this.auth.register(dto.email, dto.password, readSessionToken(req)));
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const here = `login:${req.ip}:${dto.email}`;
    this.limiter.hit(here, 10, QUARTER_HOUR);
    this.limiter.hit(`login-ip:${req.ip}`, 50, QUARTER_HOUR);
    this.limiter.hit(`login-email:${dto.email}`, 100, QUARTER_HOUR);
    const result = await this.auth.login(dto.email, dto.password, readSessionToken(req));
    this.limiter.clear(here);
    return this.loggedIn(res, result);
  }

  /** Called by scripts/claim-owner.ts on the server; the web app never handles the secret. */
  @Public()
  @Post('claim-owner')
  @HttpCode(204)
  async claimOwner(@Body() dto: ClaimOwnerDto, @Req() req: Request): Promise<void> {
    this.limiter.hit(`claim:${req.ip}`, 5, QUARTER_HOUR);
    await this.auth.claimOwner(dto.secret, dto.email, dto.password);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(req.session!.sessionId);
    clearSessionCookie(res);
  }

  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logoutAll(req.session!.userId);
    clearSessionCookie(res);
  }

  private loggedIn(res: Response, { email, token }: { email: string; token: string }) {
    setSessionCookie(res, token);
    return { user: { email }, csrfToken: csrfTokenFor(token), ownerSetupPending: false, registrationOpen: isRegistrationOpen() };
  }
}
