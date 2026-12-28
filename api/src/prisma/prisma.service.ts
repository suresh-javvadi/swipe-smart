import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

// NestJS concept: a "provider" is any class Nest can construct and inject
// into other classes via the constructor. Marking this class @Injectable()
// makes it a provider; registering it in a module's `providers` array (see
// prisma.module.ts) is what lets other services ask for it by type.
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not set');
    }
    super({ adapter: new PrismaPg({ connectionString }) });
  }

  // OnModuleInit / OnModuleDestroy are Nest lifecycle hooks: Nest calls
  // these automatically when the app starts up and shuts down.
  async onModuleInit() {
    await this.$connect();
    this.logger.log('Connected to PostgreSQL');
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
