import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { selectRule, toIsoDate, validateRewardRuleShape, validateRuleSet, type IsoDate } from '@swipe-smart/rules-engine';
import { readSnapshot, runLocked } from '../common/locked-transaction';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { toRuleInput } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import type {
  ChangeCapLimitDto,
  CreateCapDto,
  CreateCardProductDto,
  EndDto,
  SetExclusionsDto,
  SetPointValueDto,
  UpdateCardProductDto,
  UpsertOfferDto,
  UpsertRuleDto,
} from './dto/card-product.dto';

const productInclude = {
  rewardRules: { include: { merchant: true, category: true, capGroup: true }, orderBy: [{ priority: 'asc' }, { validFrom: 'desc' }] },
  capGroups: { include: { limitChanges: { orderBy: { validFrom: 'asc' } } }, orderBy: { name: 'asc' } },
  offers: { include: { merchant: true }, orderBy: [{ title: 'asc' }, { validFrom: 'desc' }] },
  pointValues: { orderBy: { validFrom: 'desc' } },
  changes: { orderBy: { createdAt: 'desc' }, take: 100, include: { user: { select: { email: true } } } },
  _count: { select: { cards: true } },
} satisfies Prisma.CardProductInclude;

type FullProduct = Prisma.CardProductGetPayload<{ include: typeof productInclude }>;
type FullRule = FullProduct['rewardRules'][number];
type FullOffer = FullProduct['offers'][number];
type Entity = 'PRODUCT' | 'RULE' | 'CAP' | 'OFFER' | 'POINT_VALUE';
type Action = 'CREATED' | 'UPDATED' | 'REPLACED' | 'ENDED' | 'REMOVED' | 'ARCHIVED' | 'RESTORED';

/** A date on which `ruleId` or `offerId` decided what a recorded purchase earned or saved. */
interface RecordedUse {
  id: string;
  date: IsoDate;
}

function dayBefore(date: IsoDate): Date {
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() - 1);
  return day;
}

function assertRealDate(date: IsoDate): void {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime()) || toIsoDate(parsed) !== date) throw new BadRequestException(`"${date}" is not a real date`);
}

const latest = (uses: readonly RecordedUse[]): IsoDate | null => uses.reduce<IsoDate | null>((max, u) => (!max || u.date > max ? u.date : max), null);

/**
 * The card catalogue. System products (no owner) are read-only here; a
 * user's own products can be changed, but only forwards in time: whatever
 * decided a recorded purchase's reward is ended and followed by a new
 * version, never rewritten. The reward maths itself stays in the rules
 * engine -- this service only stores and validates its input.
 *
 * Every write locks the product row first. Purchases share-lock it
 * (TransactionsService.lockCatalogue), so none can be recorded between the
 * "is this rule used yet?" check and the change.
 */
@Injectable()
export class CardProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
  ) {}

  async list(includeArchived: boolean) {
    const userId = await this.currentUser.getCurrentUserId();
    const today = toIsoDate(new Date());
    const products = await this.prisma.cardProduct.findMany({
      where: { OR: [{ ownerId: null }, { ownerId: userId }], ...(includeArchived ? {} : { archivedAt: null }) },
      include: { rewardRules: true, offers: true, _count: { select: { cards: { where: { userId } } } } },
      orderBy: [{ bank: 'asc' }, { name: 'asc' }],
    });
    return products.map((product) => ({
      ...this.productFields(product),
      linkedCards: product._count.cards,
      activeRules: product.rewardRules.filter((r) => r.kind === 'EARN' && this.status(r, today) === 'ACTIVE').length,
      activeOffers: product.offers.filter((o) => this.status(o, today) === 'ACTIVE').length,
    }));
  }

  async get(id: string) {
    const userId = await this.currentUser.getCurrentUserId();
    return readSnapshot(this.prisma, (tx) => this.view(tx, id, userId));
  }

  async create(dto: CreateCardProductDto) {
    const userId = await this.currentUser.getCurrentUserId();
    assertRealDate(dto.effectiveFrom);
    const isPoints = dto.rewardType === 'POINTS';
    if (isPoints ? dto.cashbackBps !== undefined : dto.points !== undefined || dto.perAmountPaise !== undefined || dto.paisePerPoint !== undefined) {
      throw new BadRequestException(`These earning details do not fit a ${dto.rewardType} card`);
    }
    if ((dto.points === undefined) !== (dto.perAmountPaise === undefined)) {
      throw new BadRequestException('points and perAmountPaise must be given together');
    }

    return this.refusingDuplicates(() =>
      runLocked(this.prisma, async (tx) => {
        await this.assertNotBuiltIn(tx, dto.bank, dto.name);
        const product = await tx.cardProduct.create({
          data: {
            ownerId: userId,
            bank: dto.bank.trim(),
            name: dto.name.trim(),
            network: dto.network ?? null,
            description: dto.description?.trim() || null,
            rewardType: dto.rewardType,
            pointsUnitName: isPoints ? 'Reward Points' : null,
          },
        });
        await this.record(tx, product.id, userId, 'PRODUCT', product.id, 'CREATED', null, this.productFields(product));
        if (dto.points !== undefined || dto.cashbackBps !== undefined) {
          await this.insertRule(tx, product, userId, {
            kind: 'EARN',
            points: dto.points,
            perAmountPaise: dto.perAmountPaise,
            cashbackBps: dto.cashbackBps,
            effectiveFrom: dto.effectiveFrom,
          });
        }
        for (const categoryId of dto.excludedCategoryIds ?? []) {
          await this.insertRule(tx, product, userId, { kind: 'EXCLUDE', categoryId, effectiveFrom: dto.effectiveFrom });
        }
        if (dto.paisePerPoint !== undefined) await this.savePointValue(tx, product.id, userId, dto.paisePerPoint, dto.effectiveFrom);
        await this.assertRulesValid(tx, product.id);
        return this.view(tx, product.id, userId);
      }),
    );
  }

  async update(id: string, dto: UpdateCardProductDto) {
    return this.refusingDuplicates(() =>
      this.change(id, async (tx, before, userId) => {
        const after = await tx.cardProduct.update({
          where: { id },
          data: {
            bank: dto.bank.trim(),
            name: dto.name.trim(),
            ...(dto.network !== undefined && { network: dto.network }),
            ...(dto.description !== undefined && { description: dto.description?.trim() || null }),
          },
        });
        if (after.bankKey !== before.bankKey || after.nameKey !== before.nameKey) await this.assertNotBuiltIn(tx, dto.bank, dto.name);
        await this.record(tx, id, userId, 'PRODUCT', id, 'UPDATED', this.productFields(before), this.productFields(after));
      }),
    );
  }

  /** Archiving hides a product from new cards; cards already on it keep earning. */
  async setArchived(id: string, archived: boolean) {
    return this.change(
      id,
      async (tx, before, userId) => {
        if ((before.archivedAt !== null) === archived) {
          throw new ConflictException(archived ? 'This card product is already archived' : 'This card product is not archived');
        }
        await tx.cardProduct.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
        await this.record(tx, id, userId, 'PRODUCT', id, archived ? 'ARCHIVED' : 'RESTORED', null, null);
      },
      { allowArchived: true },
    );
  }

  async addRule(id: string, dto: UpsertRuleDto) {
    return this.change(id, async (tx, product, userId) => {
      this.assertAfter(dto.effectiveFrom, await this.ruleUses(tx, product, userId), 'Rewards are');
      await this.insertRule(tx, product, userId, dto);
      await this.assertRulesValid(tx, id);
    });
  }

  async replaceRule(id: string, ruleId: string, dto: UpsertRuleDto) {
    return this.change(id, async (tx, product, userId) => {
      const rule = this.findIn(product.rewardRules, ruleId, 'Reward rule');
      this.assertAfter(dto.effectiveFrom, await this.ruleUses(tx, product, userId), 'Rewards are');
      this.assertNotEnded(rule, dto.effectiveFrom);
      await this.closeRule(tx, rule, dto.effectiveFrom);
      const created = await this.insertRule(tx, product, userId, dto, false);
      await this.record(tx, id, userId, 'RULE', created.id, 'REPLACED', this.ruleView(rule), this.ruleView(created));
      await this.assertRulesValid(tx, id);
    });
  }

  async endRule(id: string, ruleId: string, dto: EndDto) {
    return this.change(id, async (tx, product, userId) => {
      const rule = this.findIn(product.rewardRules, ruleId, 'Reward rule');
      this.assertCanEnd(rule, dto.lastDay, (await this.ruleUses(tx, product, userId)).filter((u) => u.id === ruleId));
      const ended = await tx.rewardRule.update({
        where: { id: ruleId },
        data: { validTo: new Date(dto.lastDay) },
        include: { merchant: true, category: true, capGroup: true },
      });
      await this.record(tx, id, userId, 'RULE', ruleId, 'ENDED', this.ruleView(rule), this.ruleView(ended));
    });
  }

  async removeRule(id: string, ruleId: string) {
    return this.change(id, async (tx, product, userId) => {
      const rule = this.findIn(product.rewardRules, ruleId, 'Reward rule');
      if ((await this.ruleUses(tx, product, userId)).some((u) => u.id === ruleId)) {
        throw new ConflictException('Recorded purchases used this rule, so it cannot be removed; end it instead');
      }
      await tx.rewardRule.delete({ where: { id: ruleId } });
      await this.record(tx, id, userId, 'RULE', ruleId, 'REMOVED', this.ruleView(rule), null);
    });
  }

  /** Makes exactly these categories excluded from `effectiveFrom` on, ending or adding exclusion rules as needed. */
  async setExclusions(id: string, dto: SetExclusionsDto) {
    return this.change(id, async (tx, product, userId) => {
      this.assertAfter(dto.effectiveFrom, await this.ruleUses(tx, product, userId), 'Rewards are');
      const wanted = new Set(dto.categoryIds);
      const current = product.rewardRules.filter(
        (r) => r.kind === 'EXCLUDE' && r.categoryId && !r.merchantId && !r.channel && (!r.validTo || toIsoDate(r.validTo) >= dto.effectiveFrom),
      );
      if (current.some((r) => toIsoDate(r.validFrom) > dto.effectiveFrom)) {
        throw new ConflictException('An exclusion is already set to start after this date; choose a later date or remove it first');
      }
      for (const rule of current) {
        if (wanted.has(rule.categoryId!) && !rule.validTo) {
          wanted.delete(rule.categoryId!); // already excluded with no end
          continue;
        }
        const ended = await this.closeRule(tx, rule, dto.effectiveFrom);
        await this.record(tx, id, userId, 'RULE', rule.id, ended ? 'ENDED' : 'REMOVED', this.ruleView(rule), ended);
      }
      for (const categoryId of wanted) {
        await this.insertRule(tx, product, userId, { kind: 'EXCLUDE', categoryId, effectiveFrom: dto.effectiveFrom });
      }
      await this.assertRulesValid(tx, id);
    });
  }

  async addCap(id: string, dto: CreateCapDto) {
    return this.change(id, async (tx, product, userId) => {
      const name = dto.name.trim();
      if (product.capGroups.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        throw new ConflictException(`This card product already has a cap called "${name}"`);
      }
      const cap = await tx.capGroup.create({ data: { productId: id, name, unit: dto.unit, limit: dto.limit, period: dto.period } });
      await this.record(tx, id, userId, 'CAP', cap.id, 'CREATED', null, { name, unit: dto.unit, limit: dto.limit, period: dto.period });
    });
  }

  /** Dated, so the same cap keeps its usage while its limit changes. */
  async changeCapLimit(id: string, capId: string, dto: ChangeCapLimitDto) {
    return this.change(id, async (tx, product, userId) => {
      assertRealDate(dto.effectiveFrom);
      const cap = this.findIn(product.capGroups, capId, 'Reward cap');
      const cappedRules = new Set(product.rewardRules.filter((r) => r.capGroupId === capId).map((r) => r.id));
      this.assertAfter(dto.effectiveFrom, (await this.ruleUses(tx, product, userId)).filter((u) => cappedRules.has(u.id)), 'Rewards under this cap are');
      const validFrom = new Date(dto.effectiveFrom);
      const previous = cap.limitChanges.filter((l) => l.validFrom <= validFrom).at(-1)?.limit ?? cap.limit;
      if (previous === dto.limit) throw new BadRequestException('The cap already has this limit on that date');
      await tx.capLimitChange.upsert({
        where: { capGroupId_validFrom: { capGroupId: capId, validFrom } },
        create: { capGroupId: capId, limit: dto.limit, validFrom },
        update: { limit: dto.limit },
      });
      await this.record(tx, id, userId, 'CAP', capId, 'UPDATED', { name: cap.name, limit: previous }, { name: cap.name, limit: dto.limit, effectiveFrom: dto.effectiveFrom });
    });
  }

  async removeCap(id: string, capId: string) {
    return this.change(id, async (tx, product, userId) => {
      const cap = this.findIn(product.capGroups, capId, 'Reward cap');
      if (product.rewardRules.some((r) => r.capGroupId === capId)) {
        throw new ConflictException('A reward rule, current or past, uses this cap, so it cannot be removed');
      }
      await tx.capGroup.delete({ where: { id: capId } });
      await this.record(tx, id, userId, 'CAP', capId, 'REMOVED', { name: cap.name, unit: cap.unit, limit: cap.limit, period: cap.period }, null);
    });
  }

  async addOffer(id: string, dto: UpsertOfferDto) {
    return this.change(id, async (tx, _product, userId) => {
      const offer = await this.insertOffer(tx, id, dto, null);
      await this.record(tx, id, userId, 'OFFER', offer.id, 'CREATED', null, this.offerView(offer));
    });
  }

  async replaceOffer(id: string, offerId: string, dto: UpsertOfferDto) {
    return this.change(id, async (tx, product, userId) => {
      const offer = this.findIn(product.offers, offerId, 'Offer');
      const seriesId = offer.seriesId ?? offer.id;
      this.assertAfter(dto.effectiveFrom, await this.offerUses(tx, seriesId), 'This offer is');
      this.assertNotEnded(offer, dto.effectiveFrom);
      if (dto.effectiveFrom > toIsoDate(offer.validFrom)) {
        await tx.offer.update({ where: { id: offerId }, data: { validTo: dayBefore(dto.effectiveFrom) } });
        await this.assertNoOtherVersion(tx, offer, dto);
      } else {
        await tx.offer.delete({ where: { id: offerId } }); // the new version covers all of it, and it was never used from that date
      }
      const created = await this.insertOffer(tx, id, dto, seriesId);
      await this.record(tx, id, userId, 'OFFER', created.id, 'REPLACED', this.offerView(offer), this.offerView(created));
    });
  }

  async endOffer(id: string, offerId: string, dto: EndDto) {
    return this.change(id, async (tx, product, userId) => {
      const offer = this.findIn(product.offers, offerId, 'Offer');
      const uses = await tx.offerRedemption.findMany({ where: { offerId }, select: { purchase: { select: { date: true } } } });
      this.assertCanEnd(offer, dto.lastDay, uses.map((u) => ({ id: offerId, date: toIsoDate(u.purchase.date) })));
      const ended = await tx.offer.update({ where: { id: offerId }, data: { validTo: new Date(dto.lastDay) }, include: { merchant: true } });
      await this.record(tx, id, userId, 'OFFER', offerId, 'ENDED', this.offerView(offer), this.offerView(ended));
    });
  }

  async removeOffer(id: string, offerId: string) {
    return this.change(id, async (tx, product, userId) => {
      const offer = this.findIn(product.offers, offerId, 'Offer');
      if ((await tx.offerRedemption.count({ where: { offerId } })) > 0) {
        throw new ConflictException('Recorded purchases used this offer, so it cannot be removed; end it instead');
      }
      await tx.offer.delete({ where: { id: offerId } });
      await this.record(tx, id, userId, 'OFFER', offerId, 'REMOVED', this.offerView(offer), null);
    });
  }

  /** Only affects how recommendations value points; nothing recorded stores a point's value. */
  async setPointValue(id: string, dto: SetPointValueDto) {
    return this.change(id, async (tx, _product, userId) => {
      assertRealDate(dto.effectiveFrom);
      await this.savePointValue(tx, id, userId, dto.paisePerPoint, dto.effectiveFrom);
    });
  }

  // ---------- shared steps ----------

  /** Locks one of the user's own products, applies `write` and returns the result. */
  private async change(
    id: string,
    write: (tx: Prisma.TransactionClient, product: FullProduct, userId: string) => Promise<void>,
    opts?: { allowArchived?: boolean },
  ) {
    const userId = await this.currentUser.getCurrentUserId();
    return runLocked(this.prisma, async (tx) => {
      const found = await tx.cardProduct.findFirst({ where: { id, OR: [{ ownerId: null }, { ownerId: userId }] } });
      if (!found) throw new NotFoundException('Card product not found');
      if (!found.ownerId) throw new ForbiddenException('Built-in card products cannot be changed here');
      await tx.$queryRaw`SELECT id FROM "CardProduct" WHERE id = ${id} FOR UPDATE`;
      const product = await tx.cardProduct.findUniqueOrThrow({ where: { id }, include: productInclude });
      if (product.archivedAt && !opts?.allowArchived) throw new ConflictException('This card product is archived; restore it first');
      await write(tx, product, userId);
      return this.view(tx, id, userId);
    });
  }

  /** The database only keeps names unique within one user's own products; a copy of a built-in one is refused here. */
  private async assertNotBuiltIn(tx: Prisma.TransactionClient, bank: string, name: string): Promise<void> {
    const [match] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "CardProduct" WHERE "ownerId" IS NULL AND "bankKey" = resolve_bank_key(${bank}) AND "nameKey" = product_name_key(${name})`;
    if (match) throw new ConflictException('This bank already has a card product with that name');
  }

  private async refusingDuplicates<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('This bank already has a card product with that name');
      }
      throw err;
    }
  }

  /**
   * Which rule decided each recorded purchase made on this product: the one
   * its frozen accrual names, or the exclusion that matched when there is
   * no accrual.
   */
  private async ruleUses(tx: Prisma.TransactionClient, product: FullProduct, userId: string): Promise<RecordedUse[]> {
    const accruals = await tx.rewardAccrual.findMany({
      where: { rule: { productId: product.id }, transaction: { card: { userId } } },
      select: { ruleId: true, transaction: { select: { purchase: { select: { date: true } } } } },
    });
    const uses: RecordedUse[] = accruals.map((a) => ({ id: a.ruleId!, date: toIsoDate(a.transaction.purchase.date) }));

    const rules = product.rewardRules.map(toRuleInput);
    const unrewarded = await tx.transaction.findMany({
      where: { card: { productId: product.id, userId }, rewardAccrual: null },
      select: { purchase: { select: { merchantId: true, categoryId: true, channel: true, date: true } } },
    });
    for (const { purchase } of unrewarded) {
      const date = toIsoDate(purchase.date);
      const rule = selectRule(rules, { ...purchase, date });
      if (rule?.kind === 'EXCLUDE') uses.push({ id: rule.id, date });
    }
    return uses;
  }

  private async offerUses(tx: Prisma.TransactionClient, seriesId: string): Promise<RecordedUse[]> {
    const redemptions = await tx.offerRedemption.findMany({
      where: { offer: { OR: [{ id: seriesId }, { seriesId }] } },
      select: { offerId: true, purchase: { select: { date: true } } },
    });
    return redemptions.map((r) => ({ id: r.offerId, date: toIsoDate(r.purchase.date) }));
  }

  /** A change may not start on or before a purchase that was already calculated without it. */
  private assertAfter(effectiveFrom: IsoDate, uses: readonly RecordedUse[], subject: string): void {
    assertRealDate(effectiveFrom);
    const last = latest(uses);
    if (last && effectiveFrom <= last) {
      throw new ConflictException(`${subject} already recorded for a purchase on ${last}, so a change can start on the day after at the earliest`);
    }
  }

  private assertNotEnded(version: { validTo: Date | null }, effectiveFrom: IsoDate): void {
    if (version.validTo && toIsoDate(version.validTo) < effectiveFrom) {
      throw new ConflictException('This version has already ended by then; add a new one instead');
    }
  }

  private assertCanEnd(version: { validFrom: Date; validTo: Date | null }, lastDay: IsoDate, uses: readonly RecordedUse[]): void {
    assertRealDate(lastDay);
    if (lastDay < toIsoDate(version.validFrom)) throw new BadRequestException('The last day cannot be before the start date');
    if (version.validTo && toIsoDate(version.validTo) <= lastDay) throw new ConflictException('It already ends by then');
    const last = latest(uses);
    if (last && lastDay < last) throw new ConflictException(`It was used for a purchase on ${last}, so it cannot end before that`);
  }

  /** Ends a rule the day before `from`, or deletes it when it had not started by then. Returns the ended version. */
  private async closeRule(tx: Prisma.TransactionClient, rule: FullRule, from: IsoDate) {
    if (toIsoDate(rule.validFrom) >= from) {
      await tx.rewardRule.delete({ where: { id: rule.id } });
      return null;
    }
    const validTo = dayBefore(from);
    await tx.rewardRule.update({ where: { id: rule.id }, data: { validTo } });
    return this.ruleView({ ...rule, validTo });
  }

  private async insertRule(
    tx: Prisma.TransactionClient,
    product: { id: string; rewardType: 'POINTS' | 'CASHBACK' },
    userId: string,
    dto: UpsertRuleDto,
    audit = true,
  ): Promise<FullRule> {
    assertRealDate(dto.effectiveFrom);
    if (dto.validTo) assertRealDate(dto.validTo);
    if (dto.validTo && dto.validTo < dto.effectiveFrom) throw new BadRequestException('The end date cannot be before the start date');
    if (dto.merchantId && dto.categoryId) throw new BadRequestException('A rule applies to a merchant or a category, not both');
    const excludes = dto.kind === 'EXCLUDE';
    const rewardType = dto.rewardType ?? product.rewardType;
    if (excludes) {
      if (!dto.merchantId && !dto.categoryId) throw new BadRequestException('An exclusion needs a merchant or a category');
      if (dto.points || dto.cashbackBps || dto.afterCapPoints || dto.afterCapBps || dto.capGroupId) {
        throw new BadRequestException('An exclusion earns nothing, so it cannot have a rate or a cap');
      }
    } else if (rewardType === 'POINTS' ? !dto.points || !dto.perAmountPaise : !dto.cashbackBps) {
      throw new BadRequestException(rewardType === 'POINTS' ? 'Points and the amount they are earned on are required' : 'A cashback rate is required');
    }
    if (dto.afterCapPoints && !dto.capGroupId) throw new BadRequestException('A rate after the cap needs a cap');
    await this.assertTargetsExist(tx, dto);

    const rule = await tx.rewardRule.create({
      data: {
        productId: product.id,
        kind: dto.kind,
        rewardType,
        priority: dto.priority ?? this.defaultPriority(dto),
        merchantId: dto.merchantId ?? null,
        categoryId: dto.categoryId ?? null,
        channel: dto.channel ?? null,
        points: dto.points ?? 0,
        cashbackBps: dto.cashbackBps ?? 0,
        perAmountPaise: dto.perAmountPaise ?? 1,
        capGroupId: dto.capGroupId ?? null,
        afterCapPoints: dto.afterCapPoints ?? 0,
        afterCapBps: dto.afterCapBps ?? 0,
        validFrom: new Date(dto.effectiveFrom),
        validTo: dto.validTo ? new Date(dto.validTo) : null,
      },
      include: { merchant: true, category: true, capGroup: true },
    });
    if (audit) await this.record(tx, product.id, userId, 'RULE', rule.id, 'CREATED', null, this.ruleView(rule));
    return rule;
  }

  /** The most specific rate wins: merchant, then category, then channel, then everything else. */
  private defaultPriority(rule: Pick<UpsertRuleDto, 'kind' | 'merchantId' | 'categoryId' | 'channel'>): number {
    if (rule.kind === 'EXCLUDE') return 0;
    return (rule.merchantId ? 10 : rule.categoryId ? 20 : 30) - (rule.channel ? 5 : 0);
  }

  private async assertTargetsExist(tx: Prisma.TransactionClient, dto: { merchantId?: string; categoryId?: string }): Promise<void> {
    if (dto.merchantId && !(await tx.merchant.findUnique({ where: { id: dto.merchantId } }))) throw new BadRequestException('Merchant not found');
    if (dto.categoryId && !(await tx.category.findUnique({ where: { id: dto.categoryId } }))) throw new BadRequestException('Category not found');
  }

  /** Refuses (rolling back) a set of rules the engine would find ambiguous or could not calculate. */
  private async assertRulesValid(tx: Prisma.TransactionClient, productId: string): Promise<void> {
    const rows = await tx.rewardRule.findMany({ where: { productId }, include: { merchant: true, category: true } });
    const caps = await tx.capGroup.findMany({ where: { productId } });
    const rules = rows.map(toRuleInput);
    const [shape] = validateRewardRuleShape(rules, new Map(caps.map((c) => [c.id, c])));
    if (shape) {
      throw new BadRequestException(
        shape.reason.includes('capGroup') ? 'The cap must belong to this card product and count the same thing the rule earns (points or cashback)' : shape.reason,
      );
    }
    const [overlap] = validateRuleSet(rules);
    if (overlap) {
      const [a, b] = overlap.ruleIds.map((ruleId) => {
        const row = rows.find((r) => r.id === ruleId)!;
        return row.merchant?.name ?? row.category?.name ?? (row.channel ? `${row.channel.toLowerCase()} spending` : 'all spending');
      });
      throw new ConflictException(
        `${a === b ? `There is already a rate for ${a}` : `The rates for ${a} and ${b} could both apply to one purchase`} on these dates. Change or end the existing one, or give this one a different priority.`,
      );
    }
  }

  private async insertOffer(tx: Prisma.TransactionClient, productId: string, dto: UpsertOfferDto, seriesId: string | null): Promise<FullOffer> {
    assertRealDate(dto.effectiveFrom);
    if (dto.validTo) assertRealDate(dto.validTo);
    if (dto.validTo && dto.validTo < dto.effectiveFrom) throw new BadRequestException('The expiry date cannot be before the start date');
    if (dto.discountType === 'PERCENT' && dto.discountValue > 100) throw new BadRequestException('A percentage discount cannot be over 100');
    if ((dto.requiredPastSpendPaise === undefined) !== (dto.requiredPastMonths === undefined)) {
      throw new BadRequestException('Previous spend needs both an amount and a number of months');
    }
    await this.assertTargetsExist(tx, dto);
    return tx.offer.create({
      data: {
        productId,
        seriesId,
        merchantId: dto.merchantId,
        title: dto.title.trim(),
        discountType: dto.discountType,
        discountValue: dto.discountValue,
        maxDiscountPaise: dto.maxDiscountPaise ?? null,
        minSpendPaise: dto.minSpendPaise ?? 0,
        usesPerMonth: dto.usesPerMonth ?? null,
        requiredPastSpendPaise: dto.requiredPastSpendPaise ?? null,
        requiredPastMonths: dto.requiredPastMonths ?? null,
        validFrom: new Date(dto.effectiveFrom),
        validTo: dto.validTo ? new Date(dto.validTo) : null,
      },
      include: { merchant: true },
    });
  }

  private async assertNoOtherVersion(tx: Prisma.TransactionClient, offer: FullOffer, dto: UpsertOfferDto): Promise<void> {
    const seriesId = offer.seriesId ?? offer.id;
    const clash = await tx.offer.count({
      where: {
        id: { not: offer.id },
        OR: [{ id: seriesId }, { seriesId }],
        AND: [{ OR: [{ validTo: null }, { validTo: { gte: new Date(dto.effectiveFrom) } }] }],
        ...(dto.validTo && { validFrom: { lte: new Date(dto.validTo) } }),
      },
    });
    if (clash > 0) throw new ConflictException('Another version of this offer already covers these dates');
  }

  private async savePointValue(tx: Prisma.TransactionClient, productId: string, userId: string, paisePerPoint: number, effectiveFrom: IsoDate) {
    const product = await tx.cardProduct.findUniqueOrThrow({ where: { id: productId } });
    if (product.rewardType !== 'POINTS') throw new BadRequestException('A cashback card has no point value');
    const validFrom = new Date(effectiveFrom);
    const previous = await tx.pointValue.findFirst({ where: { productId, validFrom: { lte: validFrom } }, orderBy: { validFrom: 'desc' } });
    const row = await tx.pointValue.upsert({
      where: { productId_validFrom: { productId, validFrom } },
      create: { productId, paisePerPoint, validFrom },
      update: { paisePerPoint },
    });
    await this.record(tx, productId, userId, 'POINT_VALUE', row.id, previous ? 'UPDATED' : 'CREATED', previous && { paisePerPoint: previous.paisePerPoint }, {
      paisePerPoint,
      effectiveFrom,
    });
  }

  private findIn<T extends { id: string }>(rows: readonly T[], id: string, label: string): T {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new NotFoundException(`${label} not found`);
    return row;
  }

  private async record(
    tx: Prisma.TransactionClient,
    productId: string,
    userId: string,
    entity: Entity,
    entityId: string,
    action: Action,
    before: Prisma.InputJsonObject | null,
    after: Prisma.InputJsonObject | null,
  ): Promise<void> {
    await tx.catalogueChange.create({ data: { productId, userId, entity, entityId, action, before: before ?? undefined, after: after ?? undefined } });
  }

  // ---------- response shapes ----------

  private status(version: { validFrom: Date; validTo: Date | null }, today: IsoDate): 'UPCOMING' | 'ACTIVE' | 'ENDED' {
    if (toIsoDate(version.validFrom) > today) return 'UPCOMING';
    return version.validTo && toIsoDate(version.validTo) < today ? 'ENDED' : 'ACTIVE';
  }

  private productFields(p: Prisma.CardProductGetPayload<object>) {
    return {
      id: p.id,
      bank: p.bank,
      name: p.name,
      network: p.network,
      rewardType: p.rewardType,
      description: p.description,
      isSystem: p.ownerId === null,
      archivedAt: p.archivedAt?.toISOString() ?? null,
    };
  }

  private ruleView(r: FullRule) {
    return {
      id: r.id,
      kind: r.kind,
      rewardType: r.rewardType,
      priority: r.priority,
      merchantId: r.merchantId,
      merchantName: r.merchant?.name ?? null,
      categoryId: r.categoryId,
      categoryName: r.category?.name ?? null,
      channel: r.channel,
      points: r.points,
      cashbackBps: r.cashbackBps,
      perAmountPaise: r.perAmountPaise,
      capGroupId: r.capGroupId,
      capName: r.capGroup?.name ?? null,
      afterCapPoints: r.afterCapPoints,
      afterCapBps: r.afterCapBps,
      validFrom: toIsoDate(r.validFrom),
      validTo: r.validTo ? toIsoDate(r.validTo) : null,
    };
  }

  private offerView(o: FullOffer) {
    return {
      id: o.id,
      merchantId: o.merchantId,
      merchantName: o.merchant.name,
      title: o.title,
      discountType: o.discountType,
      discountValue: o.discountValue,
      maxDiscountPaise: o.maxDiscountPaise,
      minSpendPaise: o.minSpendPaise,
      usesPerMonth: o.usesPerMonth,
      requiredPastSpendPaise: o.requiredPastSpendPaise,
      requiredPastMonths: o.requiredPastMonths,
      validFrom: toIsoDate(o.validFrom),
      validTo: o.validTo ? toIsoDate(o.validTo) : null,
    };
  }

  private async view(tx: Prisma.TransactionClient, id: string, userId: string) {
    const product = await tx.cardProduct.findFirst({
      where: { id, OR: [{ ownerId: null }, { ownerId: userId }] },
      include: { ...productInclude, _count: { select: { cards: { where: { userId } } } } },
    });
    if (!product) throw new NotFoundException('Card product not found');
    const today = toIsoDate(new Date());
    const ruleUses = await this.ruleUses(tx, product, userId);
    const usedRules = new Set(ruleUses.map((u) => u.id));
    const redeemed = await tx.offerRedemption.findMany({ where: { offer: { productId: id }, purchase: { transactions: { some: { card: { userId } } } } }, select: { offerId: true } });
    const usedOffers = new Set(redeemed.map((r) => r.offerId));
    return {
      ...this.productFields(product),
      linkedCards: product._count.cards,
      /** Changes to rates and exclusions must start after this date. */
      lastRewardedDate: latest(ruleUses),
      rules: product.rewardRules.map((r) => ({ ...this.ruleView(r), status: this.status(r, today), used: usedRules.has(r.id) })),
      caps: product.capGroups.map((c) => ({
        id: c.id,
        name: c.name,
        unit: c.unit,
        period: c.period,
        limit: c.limitChanges.filter((l) => toIsoDate(l.validFrom) <= today).at(-1)?.limit ?? c.limit,
        upcomingLimits: c.limitChanges.filter((l) => toIsoDate(l.validFrom) > today).map((l) => ({ limit: l.limit, validFrom: toIsoDate(l.validFrom) })),
        inUse: product.rewardRules.some((r) => r.capGroupId === c.id),
      })),
      offers: product.offers.map((o) => ({ ...this.offerView(o), status: this.status(o, today), used: usedOffers.has(o.id) })),
      pointValues: product.pointValues.map((v) => ({ id: v.id, paisePerPoint: v.paisePerPoint, validFrom: toIsoDate(v.validFrom) })),
      changes: product.changes.map((c) => ({
        id: c.id,
        entity: c.entity,
        action: c.action,
        before: c.before,
        after: c.after,
        changedBy: c.user.email,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }
}
