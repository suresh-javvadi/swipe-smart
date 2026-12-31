import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { toIsoDate } from '@swipe-smart/rules-engine';
import { runLocked } from '../common/locked-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { CurrentUserService } from '../users/current-user.service';
import { CreateRefundDto } from './dto/create-refund.dto';

const REVERSAL_NOTE =
  'Estimated reversal, proportional to the refunded amount -- not confirmed by the bank. See CLAUDE.md\'s refund-lifecycle design note.';

interface RewardAccrualLike {
  id: string;
  pointsEarned: number | null;
  cashbackPaise: number | null;
}

/**
 * Recomputed from scratch on every refund against a leg (never
 * incremented), so repeated partial refunds never accumulate rounding
 * drift. The original pointsEarned/cashbackPaise on RewardAccrual are
 * NEVER rewritten -- this is deliberately an estimate, not a
 * bank-confirmed figure (see CLAUDE.md).
 */
function estimateReversal(accrual: RewardAccrualLike, cumulativeRefundedPaise: number, legAmountPaise: number) {
  const fraction = (points: number) => Math.min(points, Math.floor((points * cumulativeRefundedPaise) / legAmountPaise));
  return {
    reversedPointsEarned: accrual.pointsEarned != null ? fraction(accrual.pointsEarned) : 0,
    reversedCashbackPaise: accrual.cashbackPaise != null ? fraction(accrual.cashbackPaise) : 0,
  };
}

@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
    private readonly transactions: TransactionsService,
  ) {}

  /**
   * Creates a (partial or full) Refund against one Transaction leg.
   * Never deletes or rewrites the original Purchase/Transaction/
   * RewardAccrual rows -- only ever adds a Refund row and updates the
   * separate reversed* fields on RewardAccrual, and (on a whole-purchase
   * full refund) sets OfferRedemption.reversedAt. See CLAUDE.md's
   * refund-lifecycle design note for the policy this implements.
   */
  async create(dto: CreateRefundDto) {
    const userId = await this.currentUser.getCurrentUserId();

    return runLocked(this.prisma, async (tx) => {
      const initial = await tx.transaction.findFirst({
        where: { id: dto.transactionId, card: { userId } },
        select: { purchaseId: true },
      });
      if (!initial) throw new NotFoundException('Transaction not found');

      // Fixed global order -- Purchase, then this Transaction leg -- the
      // same order PurchasesService uses (Purchase first), so a
      // concurrent refund and a concurrent purchase edit/delete always
      // serialize the same way and never deadlock. See
      // TransactionsService.lockTransaction's doc.
      await this.transactions.lockPurchase(tx, initial.purchaseId, userId);
      await this.transactions.lockTransaction(tx, dto.transactionId);

      // Re-read inside the locks: the purchase or this very leg may have
      // been deleted (or replaced by a concurrent edit) between the
      // unlocked read above and acquiring these locks.
      const purchase = await tx.purchase.findUnique({
        where: { id: initial.purchaseId },
        include: { transactions: { include: { refunds: true, rewardAccrual: true } }, offerRedemption: true },
      });
      if (!purchase) throw new NotFoundException('Purchase not found');
      const leg = purchase.transactions.find((t) => t.id === dto.transactionId);
      if (!leg) throw new NotFoundException('Transaction not found');

      const alreadyRefundedPaise = leg.refunds.reduce((sum, r) => sum + r.amountPaise, 0);
      const newTotalRefundedPaise = alreadyRefundedPaise + dto.amountPaise;
      if (newTotalRefundedPaise > leg.amountPaise) {
        throw new BadRequestException(
          `Refunding ${dto.amountPaise} paise would bring this leg's total refunds to ${newTotalRefundedPaise} paise, exceeding its ${leg.amountPaise} paise charge`,
        );
      }

      const refund = await tx.refund.create({
        data: { transactionId: leg.id, amountPaise: dto.amountPaise, date: new Date(dto.date) },
      });

      let reversal: { reversedPointsEarned: number; reversedCashbackPaise: number } | null = null;
      if (leg.rewardAccrual) {
        reversal = estimateReversal(leg.rewardAccrual, newTotalRefundedPaise, leg.amountPaise);
        await tx.rewardAccrual.update({
          where: { id: leg.rewardAccrual.id },
          data: { reversedPointsEarned: reversal.reversedPointsEarned, reversedCashbackPaise: reversal.reversedCashbackPaise },
        });
      }

      let offerRedemptionReversed = false;
      if (purchase.offerRedemption && !purchase.offerRedemption.reversedAt) {
        const allLegsFullyRefunded = purchase.transactions.every((t) => {
          const refundedSoFar = t.id === leg.id ? newTotalRefundedPaise : t.refunds.reduce((sum, r) => sum + r.amountPaise, 0);
          return refundedSoFar >= t.amountPaise;
        });
        if (allLegsFullyRefunded) {
          await tx.offerRedemption.update({ where: { id: purchase.offerRedemption.id }, data: { reversedAt: new Date() } });
          offerRedemptionReversed = true;
        }
      }

      return {
        id: refund.id,
        transactionId: leg.id,
        amountPaise: refund.amountPaise,
        date: dto.date,
        legAmountPaise: leg.amountPaise,
        totalRefundedPaise: newTotalRefundedPaise,
        fullyRefunded: newTotalRefundedPaise >= leg.amountPaise,
        reward: reversal
          ? {
              originalPointsEarned: leg.rewardAccrual!.pointsEarned,
              originalCashbackPaise: leg.rewardAccrual!.cashbackPaise,
              estimatedReversedPointsEarned: reversal.reversedPointsEarned,
              estimatedReversedCashbackPaise: reversal.reversedCashbackPaise,
              note: REVERSAL_NOTE,
            }
          : null,
        offerRedemptionReversed,
      };
    });
  }

  /** Refund history, ownership-checked. Filters to one transaction when given, otherwise every refund across the user's own cards. */
  async findAll(transactionId?: string) {
    const userId = await this.currentUser.getCurrentUserId();
    const refunds = await this.prisma.refund.findMany({
      where: { transaction: { card: { userId }, ...(transactionId ? { id: transactionId } : {}) } },
      orderBy: { date: 'desc' },
    });
    return refunds.map((r) => ({ id: r.id, transactionId: r.transactionId, amountPaise: r.amountPaise, date: toIsoDate(r.date) }));
  }
}
