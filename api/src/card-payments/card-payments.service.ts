import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { toIsoDate } from '@swipe-smart/rules-engine';
import type { Prisma } from '../generated/prisma/client';
import { runLocked } from '../common/locked-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUserService } from '../users/current-user.service';
import { CreateCardPaymentDto } from './dto/create-card-payment.dto';
import { UpdateCardPaymentDto } from './dto/update-card-payment.dto';

@Injectable()
export class CardPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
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
   * has no downstream rows that reference it, unlike a Transaction leg),
   * row-locked so a concurrent edit and delete of the same payment
   * serialize instead of racing (lost update, or an edit succeeding
   * against a payment the delete already removed).
   */
  async update(id: string, dto: UpdateCardPaymentDto) {
    const userId = await this.currentUser.getCurrentUserId();
    return runLocked(this.prisma, async (tx) => {
      await this.lockCardPayment(tx, id);
      const existing = await tx.cardPayment.findFirst({ where: { id, card: { userId } } });
      if (!existing) throw new NotFoundException('Card payment not found');

      const updated = await tx.cardPayment.update({
        where: { id },
        data: { amountPaise: dto.amountPaise, date: new Date(dto.date) },
      });
      return this.toDetail(updated);
    });
  }

  async remove(id: string): Promise<void> {
    const userId = await this.currentUser.getCurrentUserId();
    await runLocked(this.prisma, async (tx) => {
      await this.lockCardPayment(tx, id);
      const existing = await tx.cardPayment.findFirst({ where: { id, card: { userId } } });
      if (!existing) throw new NotFoundException('Card payment not found');
      await tx.cardPayment.delete({ where: { id } });
    });
  }

  private async lockCardPayment(tx: Prisma.TransactionClient, id: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "CardPayment" WHERE id = ${id} FOR UPDATE`;
  }

  private toDetail(payment: { id: string; cardId: string; amountPaise: number; date: Date }) {
    return { id: payment.id, cardId: payment.cardId, amountPaise: payment.amountPaise, date: toIsoDate(payment.date) };
  }
}
