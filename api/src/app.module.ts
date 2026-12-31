import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { CardsModule } from './cards/cards.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { PurchasesModule } from './purchases/purchases.module';
import { RefundsModule } from './refunds/refunds.module';
import { CardPaymentsModule } from './card-payments/card-payments.module';
import { CurrentUserModule } from './users/current-user.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    CurrentUserModule,
    AuthModule,
    CardsModule,
    PurchasesModule,
    RefundsModule,
    CardPaymentsModule,
    CatalogueModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
