import { Module } from '@nestjs/common';
import { CardProductsController } from './card-products.controller';
import { CardProductsService } from './card-products.service';
import { CatalogueController } from './catalogue.controller';

@Module({
  controllers: [CatalogueController, CardProductsController],
  providers: [CardProductsService],
})
export class CatalogueModule {}
