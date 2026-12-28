import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

// NestJS concept: a "controller" declares HTTP routes. @Controller('health')
// means every route here is prefixed with /health. @Get() on the method
// below maps GET /health to it. Nest injects PrismaService through the
// constructor because PrismaModule exported it and is @Global().
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', db: 'connected' };
  }
}
