-- Prisma runs each statement of a migration in its own transaction, so
-- atomicity has to be asked for. Any failure below undoes all of it.
BEGIN;

CREATE TABLE "Bank" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Bank_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BankAlias" (
    "alias" TEXT NOT NULL,
    "bankId" TEXT NOT NULL,

    CONSTRAINT "BankAlias_pkey" PRIMARY KEY ("alias")
);

CREATE INDEX "BankAlias_bankId_idx" ON "BankAlias"("bankId");
ALTER TABLE "BankAlias" ADD CONSTRAINT "BankAlias_bankId_fkey" FOREIGN KEY ("bankId") REFERENCES "Bank"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- An alias stored any other way could never match.
ALTER TABLE "BankAlias" ADD CONSTRAINT "bank_alias_normalized_check" CHECK ("alias" = normalize_bank_name("alias") AND "alias" <> '');

INSERT INTO "Bank" ("id", "name") VALUES
  ('sbi', 'State Bank of India'), ('hdfc', 'HDFC Bank'), ('icici', 'ICICI Bank'), ('axis', 'Axis Bank'),
  ('kotak', 'Kotak Mahindra Bank'), ('yes', 'Yes Bank'), ('idfc', 'IDFC FIRST Bank'), ('indusind', 'IndusInd Bank'),
  ('rbl', 'RBL Bank'), ('au', 'AU Small Finance Bank'), ('federal', 'Federal Bank'), ('bob', 'Bank of Baroda'),
  ('pnb', 'Punjab National Bank'), ('canara', 'Canara Bank'), ('union', 'Union Bank of India'), ('amex', 'American Express'),
  ('hsbc', 'HSBC'), ('sc', 'Standard Chartered Bank'), ('idbi', 'IDBI Bank'), ('boi', 'Bank of India');

INSERT INTO "BankAlias" ("alias", "bankId") VALUES
  ('sbi', 'sbi'), ('s b i', 'sbi'), ('state bank of india', 'sbi'), ('sbi card', 'sbi'), ('sbi cards', 'sbi'),
  ('sbi cards and payment services', 'sbi'),
  ('hdfc', 'hdfc'), ('housing development finance corporation', 'hdfc'),
  ('icici', 'icici'), ('axis', 'axis'),
  ('kotak', 'kotak'), ('kotak mahindra', 'kotak'),
  ('yes', 'yes'), ('yesbank', 'yes'),
  ('idfc', 'idfc'), ('idfc first', 'idfc'),
  ('indusind', 'indusind'), ('indus ind', 'indusind'),
  ('rbl', 'rbl'), ('ratnakar', 'rbl'),
  ('au', 'au'), ('au small finance', 'au'),
  ('federal', 'federal'), ('bob', 'bob'), ('bank of baroda', 'bob'), ('bobcard', 'bob'), ('bob card', 'bob'),
  ('pnb', 'pnb'), ('punjab national', 'pnb'),
  ('canara', 'canara'), ('union', 'union'), ('union bank of india', 'union'),
  ('amex', 'amex'), ('american express', 'amex'),
  ('hsbc', 'hsbc'), ('sc', 'sc'), ('scb', 'sc'), ('standard chartered', 'sc'),
  ('idbi', 'idbi'), ('boi', 'boi'), ('bank of india', 'boi');

-- The bank's canonical id, or "unlisted:<name>" for a bank not in the table,
-- which can then only match its own normalized name.
CREATE FUNCTION resolve_bank_key(bank TEXT) RETURNS TEXT
LANGUAGE sql STABLE STRICT AS $$
  SELECT COALESCE(
    (SELECT a."bankId" FROM "BankAlias" a WHERE a."alias" = normalize_bank_name(bank)),
    'unlisted:' || normalize_bank_name(bank)
  )
$$;

CREATE OR REPLACE FUNCTION set_card_bank_key() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW."bankKey" := resolve_bank_key(NEW."bank");
  RETURN NEW;
END
$$;

-- Rekey rows whose key changes. Card and SharedLimit must move together,
-- so the foreign key between them is re-created (and re-checked) after.
ALTER TABLE "Card" DROP CONSTRAINT "Card_sharedLimitId_userId_bankKey_fkey";
UPDATE "Card" SET "bankKey" = resolve_bank_key("bank") WHERE "bankKey" <> resolve_bank_key("bank");
UPDATE "SharedLimit" s SET "bankKey" = c."bankKey" FROM "Card" c WHERE c."sharedLimitId" = s."id" AND s."bankKey" <> c."bankKey";
ALTER TABLE "Card" ADD CONSTRAINT "Card_sharedLimitId_userId_bankKey_fkey"
  FOREIGN KEY ("sharedLimitId", "userId", "bankKey") REFERENCES "SharedLimit"("id", "userId", "bankKey")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE TABLE "OpeningBalanceAdjustment" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "previousOutstandingPaise" INTEGER NOT NULL,
    "newOutstandingPaise" INTEGER NOT NULL,
    "previousOpeningDate" DATE NOT NULL,
    "newOpeningDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpeningBalanceAdjustment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OpeningBalanceAdjustment_cardId_createdAt_idx" ON "OpeningBalanceAdjustment"("cardId", "createdAt");
ALTER TABLE "OpeningBalanceAdjustment" ADD CONSTRAINT "OpeningBalanceAdjustment_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OpeningBalanceAdjustment" ADD CONSTRAINT "opening_adjustment_valid_check"
  CHECK ("newOutstandingPaise" >= 0 AND btrim("reason") <> '');

COMMIT;
