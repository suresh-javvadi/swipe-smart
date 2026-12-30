import { BadRequestException, Body, Controller, Get, Post, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUserService } from '../users/current-user.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateMerchantDto } from './dto/create-merchant.dto';

/**
 * Exposure of the Category/Merchant/CardProduct catalogue so the frontend
 * can offer name-based pickers instead of raw ids. The catalogue is
 * mostly maintained by prisma/seed.ts, but a user may need a merchant or
 * category that isn't seeded yet -- POST /categories and POST /merchants
 * let the purchase form add one on the fly. Both are idempotent by name
 * (case-insensitive): posting a name that already exists returns the
 * existing row instead of erroring or creating a duplicate, since
 * Category.name/Merchant.name are globally shared, not per-user.
 */
@Controller()
export class CatalogueController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
  ) {}

  @Get('categories')
  listCategories() {
    return this.prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  @Post('categories')
  async createCategory(@Body() dto: CreateCategoryDto) {
    const name = dto.name.trim();
    const existing = await this.prisma.category.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true, name: true },
    });
    if (existing) return existing;
    return this.prisma.category.create({ data: { name }, select: { id: true, name: true } });
  }

  @Get('merchants')
  listMerchants() {
    return this.prisma.merchant.findMany({
      select: { id: true, name: true, defaultCategoryId: true },
      orderBy: { name: 'asc' },
    });
  }

  @Post('merchants')
  async createMerchant(@Body() dto: CreateMerchantDto) {
    const category = await this.prisma.category.findUnique({ where: { id: dto.defaultCategoryId } });
    if (!category) throw new BadRequestException('defaultCategoryId does not refer to a real category');

    const name = dto.name.trim();
    const existing = await this.prisma.merchant.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true, name: true, defaultCategoryId: true },
    });
    if (existing) return existing;

    return this.prisma.merchant.create({
      data: { name, defaultCategoryId: dto.defaultCategoryId },
      select: { id: true, name: true, defaultCategoryId: true },
    });
  }

  /** The canonical key of a typed bank name ("State Bank of India" -> "sbi"); cards with equal keys can share a limit. */
  @Get('banks/resolve')
  async resolveBank(@Query('name') name?: string) {
    if (typeof name !== 'string' || !name.trim()) throw new BadRequestException('name is required');
    const [row] = await this.prisma.$queryRaw<{ bankKey: string }[]>`SELECT resolve_bank_key(${name}) AS "bankKey"`;
    return row;
  }

  /** Lets the Cards form offer a "which bank product is this?" picker. */
  @Get('card-products')
  async listCardProducts() {
    const userId = await this.currentUser.getCurrentUserId();
    return this.prisma.cardProduct.findMany({
      where: { OR: [{ ownerId: null }, { ownerId: userId }] },
      select: { id: true, bank: true, name: true, pointsUnitName: true, network: true, archivedAt: true },
      orderBy: [{ bank: 'asc' }, { name: 'asc' }],
    });
  }
}
