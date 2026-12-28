import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

// NestJS concept: a "module" is a class annotated @Module() that groups
// related providers/controllers together. @Global() means every other
// module in the app can inject PrismaService without importing
// PrismaModule itself -- useful for something as universally needed as
// the database client.
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
