-- One transaction: any failure below undoes all of it (see CLAUDE.md).
BEGIN;

-- ---------- Card products: owner, canonical identity, details ----------
CREATE FUNCTION product_name_key(name TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))
$$;

ALTER TABLE "CardProduct"
  ADD COLUMN "ownerId" TEXT,
  ADD COLUMN "bankKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "nameKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "network" TEXT,
  ADD COLUMN "rewardType" "RewardType" NOT NULL DEFAULT 'POINTS',
  ADD COLUMN "description" TEXT,
  ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE FUNCTION set_card_product_keys() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW."bankKey" := resolve_bank_key(NEW."bank");
  NEW."nameKey" := product_name_key(NEW."name");
  RETURN NEW;
END
$$;
CREATE TRIGGER card_product_keys BEFORE INSERT OR UPDATE ON "CardProduct"
  FOR EACH ROW EXECUTE FUNCTION set_card_product_keys();

-- Fires the trigger for every existing product; none has an owner, so all stay system products.
UPDATE "CardProduct" p SET "rewardType" = CASE
  WHEN EXISTS (SELECT 1 FROM "RewardRule" r WHERE r."productId" = p."id" AND r."kind" = 'EARN' AND r."rewardType" = 'CASHBACK')
  THEN 'CASHBACK'::"RewardType" ELSE 'POINTS'::"RewardType" END;

CREATE UNIQUE INDEX "CardProduct_bankKey_nameKey_key" ON "CardProduct"("bankKey", "nameKey");
ALTER TABLE "CardProduct" ADD CONSTRAINT "CardProduct_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Dated cap limits ----------
CREATE TABLE "CapLimitChange" (
    "id" TEXT NOT NULL,
    "capGroupId" TEXT NOT NULL,
    "limit" INTEGER NOT NULL,
    "validFrom" DATE NOT NULL,

    CONSTRAINT "CapLimitChange_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CapLimitChange_capGroupId_validFrom_key" ON "CapLimitChange"("capGroupId", "validFrom");
ALTER TABLE "CapLimitChange" ADD CONSTRAINT "CapLimitChange_capGroupId_fkey" FOREIGN KEY ("capGroupId") REFERENCES "CapGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------- Offer versions ----------
ALTER TABLE "Offer" ADD COLUMN "seriesId" TEXT;

-- ---------- Audit ----------
CREATE TABLE "CatalogueChange" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CatalogueChange_productId_createdAt_idx" ON "CatalogueChange"("productId", "createdAt");
ALTER TABLE "CatalogueChange" ADD CONSTRAINT "CatalogueChange_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CardProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CatalogueChange" ADD CONSTRAINT "CatalogueChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Values the rules engine could not compute with ----------
ALTER TABLE "RewardRule" ADD CONSTRAINT "reward_rule_valid_check" CHECK (
  ("validTo" IS NULL OR "validTo" >= "validFrom") AND "perAmountPaise" > 0 AND "points" >= 0 AND "afterCapPoints" >= 0
  AND "cashbackBps" BETWEEN 0 AND 10000 AND "afterCapBps" BETWEEN 0 AND 10000);
ALTER TABLE "Offer" ADD CONSTRAINT "offer_valid_check" CHECK (
  ("validTo" IS NULL OR "validTo" >= "validFrom") AND "discountValue" > 0 AND "minSpendPaise" >= 0
  AND ("discountType" = 'FLAT' OR "discountValue" <= 100)
  AND (("requiredPastSpendPaise" IS NULL) = ("requiredPastMonths" IS NULL)));
ALTER TABLE "CapGroup" ADD CONSTRAINT "cap_group_limit_check" CHECK ("limit" > 0);
ALTER TABLE "CapLimitChange" ADD CONSTRAINT "cap_limit_change_check" CHECK ("limit" > 0);

COMMIT;
