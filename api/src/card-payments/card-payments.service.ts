import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { toIsoDate } from '@swipe-smart/rules-engine';
import type { Prisma } from '../generated/prisma/client';
import { runLocked } from '../common/locked-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { CreateCardPaymentDto } from './dto/create-card-payment.dto';
import { UpdateCardPaymentDto } from './dto/update-card-payment.dto';

@Injectable()
export class CardPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
    private readonly transactions: TransactionsService,
  ) {}

  async create(dto: CreateCardPaymentDto) {
    const userId = await this.currentUser.getCurrentUserId();
    const card = await this.prisma.card.findFirst({ where: { id: dto.cardId, userId } });
    if (!card) throw new BadRequestException(`Card not found or not owned by the current user: ${dto.cardId}`);

    // No row lock needed for create: a payment only ever reduces
    // outstanding, so two concurrent payments can never cause an
    // over-limit/overspend invariant violation the way a purchase or
    // offer redemption can -- each is an independently safe, unconditional
    // write with nothing to validate against the other.
    const payment = await this.prisma.cardPayment.create({
      data: { cardId: dto.cardId, amountPaise: dto.amountPaise, date: new Date(dto.date) },
    });
    return this.toDetail(payment);
  }

  /** Ownership-checked history, optionally filtered to one card. */
  async findAll(cardId?: string) {
    const userId = await this.currentUser.getCurrentUserId();
    const payments = await this.prisma.cardPayment.findMany({
      where: { card: { userId }, ...(cardId ? { cardId } : {}) },
      orderBy: { date: 'desc' },
    });
    return payments.map((p) => this.toDetail(p));
  }

  /**
   * Edit is a plain field update (never a leg replacement -- CardPayment
   * has no downstream rows that reference it, unlike a Transaction leg).
   * Shrinking or deleting a payment takes back credit that a purchase may
   * already have used, so both hold the same card and shared-limit locks
   * purchases do, and are checked against the limit.
   */
  async update(id: string, dto: UpdateCardPaymentDto) {
    const userId = await this.currentUser.getCurrentUserId();
    return runLocked(this.prisma, async (tx) => {
      const payment = await this.lockOwnedPayment(tx, id, userId);
      const updated = await this.transactions.guardLimit(tx, payment.cardId, dto.confirmOverLimit, () =>
        tx.cardPayment.update({ where: { id }, data: { amountPaise: dto.amountPaise, date: new Date(dto.date) } }),
      );
      return this.toDetail(updated);
    });
  }

  async remove(id: string, confirmOverLimit = false): Promise<void> {
    const userId = await this.currentUser.getCurrentUserId();
    await runLocked(this.prisma, async (tx) => {
      const payment = await this.lockOwnedPayment(tx, id, userId);
      await this.transactions.guardLimit(tx, payment.cardId, confirmOverLimit, () => tx.cardPayment.delete({ where: { id } }));
    });
  }

  /** Locks Card, then SharedLimit (lockCards), then the payment, and returns the payment as it is under those locks. */
  private async lockOwnedPayment(tx: Prisma.TransactionClient, id: string, userId: string) {
    const where = { id, card: { userId } };
    const found = await tx.cardPayment.findFirst({ where }); // cardId never changes, so it is safe to lock by
    if (!found) throw new NotFoundException('Card payment not found');
    await this.transactions.lockCards(tx, [found.cardId], userId);
    await tx.$queryRaw`SELECT id FROM "CardPayment" WHERE id = ${id} FOR UPDATE`;
    const payment = await tx.cardPayment.findFirst({ where });
    if (!payment) throw new NotFoundException('Card payment not found');
    return payment;
  }

  private toDetail(payment: { id: string; cardId: string; amountPaise: number; date: Date }) {
    return { id: payment.id, cardId: payment.cardId, amountPaise: payment.amountPaise, date: toIsoDate(payment.date) };
  }
}
