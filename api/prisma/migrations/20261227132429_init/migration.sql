-- CreateEnum
CREATE TYPE "Channel" AS ENUM ('ONLINE', 'OFFLINE');

-- CreateEnum
CREATE TYPE "RuleKind" AS ENUM ('EARN', 'EXCLUDE');

-- CreateEnum
CREATE TYPE "RewardType" AS ENUM ('POINTS', 'CASHBACK');

-- CreateEnum
CREATE TYPE "CapUnit" AS ENUM ('POINTS', 'PAISE');

-- CreateEnum
CREATE TYPE "CapPeriod" AS ENUM ('CALENDAR_MONTH', 'STATEMENT_CYCLE');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('FLAT', 'PERCENT');

-- CreateEnum
CREATE TYPE "TransactionSource" AS ENUM ('MANUAL', 'SMS', 'STATEMENT', 'EMAIL');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "utilisationWarnPercent" INTEGER NOT NULL DEFAULT 30,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Card" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT,
    "name" TEXT NOT NULL,
    "bank" TEXT NOT NULL,
    "billingDay" INTEGER NOT NULL,
    "dueDay" INTEGER NOT NULL,
    "creditLimitPaise" INTEGER NOT NULL,
    "openingOutstandingPaise" INTEGER NOT NULL DEFAULT 0,
    "openingDate" DATE NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Card_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT,
    "categoryId" TEXT NOT NULL,
    "channel" "Channel" NOT NULL,
    "date" DATE NOT NULL,
    "totalAmountPaise" INTEGER NOT NULL,
    "note" TEXT,
    "source" "TransactionSource" NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transaction" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CardPayment" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CardPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RewardAccrual" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "ruleId" TEXT,
    "rewardType" "RewardType" NOT NULL,
    "pointsEarned" INTEGER,
    "cashbackPaise" INTEGER,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RewardAccrual_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CardProduct" (
    "id" TEXT NOT NULL,
    "bank" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pointsUnitName" TEXT,

    CONSTRAINT "CardProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Category" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Merchant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "defaultCategoryId" TEXT NOT NULL,

    CONSTRAINT "Merchant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CapGroup" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "limit" INTEGER NOT NULL,
    "unit" "CapUnit" NOT NULL,
    "period" "CapPeriod" NOT NULL,

    CONSTRAINT "CapGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RewardRule" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "kind" "RuleKind" NOT NULL DEFAULT 'EARN',
    "rewardType" "RewardType" NOT NULL DEFAULT 'POINTS',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "merchantId" TEXT,
    "categoryId" TEXT,
    "channel" "Channel",
    "points" INTEGER NOT NULL DEFAULT 0,
    "cashbackBps" INTEGER NOT NULL DEFAULT 0,
    "perAmountPaise" INTEGER NOT NULL DEFAULT 10000,
    "capGroupId" TEXT,
    "afterCapPoints" INTEGER NOT NULL DEFAULT 0,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,

    CONSTRAINT "RewardRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Offer" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "discountType" "DiscountType" NOT NULL,
    "discountValue" INTEGER NOT NULL,
    "maxDiscountPaise" INTEGER,
    "minSpendPaise" INTEGER NOT NULL DEFAULT 0,
    "usesPerMonth" INTEGER,
    "requiredPastSpendPaise" INTEGER,
    "requiredPastMonths" INTEGER,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,

    CONSTRAINT "Offer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfferRedemption" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "discountPaise" INTEGER NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfferRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PointValue" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "paisePerPoint" INTEGER NOT NULL,
    "validFrom" DATE NOT NULL,

    CONSTRAINT "PointValue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Card_userId_idx" ON "Card"("userId");

-- CreateIndex
CREATE INDEX "Purchase_date_idx" ON "Purchase"("date");

-- CreateIndex
CREATE INDEX "Transaction_cardId_createdAt_idx" ON "Transaction"("cardId", "createdAt");

-- CreateIndex
CREATE INDEX "Transaction_purchaseId_idx" ON "Transaction"("purchaseId");

-- CreateIndex
CREATE INDEX "Refund_transactionId_idx" ON "Refund"("transactionId");

-- CreateIndex
CREATE INDEX "CardPayment_cardId_date_idx" ON "CardPayment"("cardId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "RewardAccrual_transactionId_key" ON "RewardAccrual"("transactionId");

-- CreateIndex
CREATE INDEX "RewardAccrual_ruleId_idx" ON "RewardAccrual"("ruleId");

-- CreateIndex
CREATE UNIQUE INDEX "CardProduct_bank_name_key" ON "CardProduct"("bank", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Category_name_key" ON "Category"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Merchant_name_key" ON "Merchant"("name");

-- CreateIndex
CREATE UNIQUE INDEX "CapGroup_productId_name_key" ON "CapGroup"("productId", "name");

-- CreateIndex
CREATE INDEX "RewardRule_productId_validFrom_idx" ON "RewardRule"("productId", "validFrom");

-- CreateIndex
CREATE INDEX "Offer_productId_merchantId_idx" ON "Offer"("productId", "merchantId");

-- CreateIndex
CREATE UNIQUE INDEX "OfferRedemption_purchaseId_key" ON "OfferRedemption"("purchaseId");

-- CreateIndex
CREATE INDEX "OfferRedemption_offerId_reversedAt_idx" ON "OfferRedemption"("offerId", "reversedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PointValue_productId_validFrom_key" ON "PointValue"("productId", "validFrom");

-- AddForeignKey
ALTER TABLE "Card" ADD CONSTRAINT "Card_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Card" ADD CONSTRAINT "Card_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CardProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CardPayment" ADD CONSTRAINT "CardPayment_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardAccrual" ADD CONSTRAINT "RewardAccrual_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardAccrual" ADD CONSTRAINT "RewardAccrual_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "RewardRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Merchant" ADD CONSTRAINT "Merchant_defaultCategoryId_fkey" FOREIGN KEY ("defaultCategoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapGroup" ADD CONSTRAINT "CapGroup_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CardProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardRule" ADD CONSTRAINT "RewardRule_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CardProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardRule" ADD CONSTRAINT "RewardRule_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardRule" ADD CONSTRAINT "RewardRule_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardRule" ADD CONSTRAINT "RewardRule_capGroupId_fkey" FOREIGN KEY ("capGroupId") REFERENCES "CapGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CardProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfferRedemption" ADD CONSTRAINT "OfferRedemption_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfferRedemption" ADD CONSTRAINT "OfferRedemption_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointValue" ADD CONSTRAINT "PointValue_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CardProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-added: Prisma 7 has no @@check attribute in schema.prisma, so this
-- constraint is written directly here. It enforces that a RewardAccrual
-- row is populated consistently with its rewardType (approved schema
-- clarification: "add validation for RewardAccrual... enforce through
-- database constraints where practical"). Verified against real
-- PostgreSQL in a throwaway database before this migration was written.
ALTER TABLE "RewardAccrual" ADD CONSTRAINT "reward_accrual_type_check" CHECK (
  ("rewardType" = 'POINTS'   AND "pointsEarned" IS NOT NULL AND "cashbackPaise" IS NULL) OR
  ("rewardType" = 'CASHBACK' AND "cashbackPaise" IS NOT NULL AND "pointsEarned" IS NULL)
);
