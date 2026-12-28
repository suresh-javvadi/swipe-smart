-- AlterTable
ALTER TABLE "RewardAccrual" ADD COLUMN     "reversedCashbackPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reversedPointsEarned" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "RewardRule" ADD COLUMN     "afterCapBps" INTEGER NOT NULL DEFAULT 0;
