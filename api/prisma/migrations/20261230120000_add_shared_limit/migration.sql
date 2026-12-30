-- AlterTable
ALTER TABLE "Card" ADD COLUMN     "sharedLimitId" TEXT;

-- CreateTable
CREATE TABLE "SharedLimit" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "limitPaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharedLimit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SharedLimit_userId_idx" ON "SharedLimit"("userId");

-- CreateIndex
CREATE INDEX "Card_sharedLimitId_idx" ON "Card"("sharedLimitId");

-- AddForeignKey
ALTER TABLE "SharedLimit" ADD CONSTRAINT "SharedLimit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Card" ADD CONSTRAINT "Card_sharedLimitId_fkey" FOREIGN KEY ("sharedLimitId") REFERENCES "SharedLimit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
