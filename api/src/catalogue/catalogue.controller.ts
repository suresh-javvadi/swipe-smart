import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Read-only exposure of the Category/Merchant/CardProduct catalogue so
 * the frontend can offer name-based pickers instead of raw ids. No
 * mutation endpoints -- the catalogue itself is only ever changed by
 * prisma/seed.ts.
 */
@Controller()
export class CatalogueController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('categories')
  listCategories() {
    return this.prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  @Get('merchants')
  listMerchants() {
    return this.prisma.merchant.findMany({
      select: { id: true, name: true, defaultCategoryId: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Lets the Cards form offer a "which bank product is this?" picker. */
  @Get('card-products')
  listCardProducts() {
    return this.prisma.cardProduct.findMany({
      select: { id: true, bank: true, name: true, pointsUnitName: true },
      orderBy: [{ bank: 'asc' }, { name: 'asc' }],
    });
  }
}
