-- "HDFC", " hdfc " and "HDFC Bank Ltd." are one bank. Never returns '' for a non-blank name.
CREATE FUNCTION normalize_bank_name(bank TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT regexp_replace(lower(btrim(regexp_replace(bank, '[[:space:].]+', ' ', 'g'))), '( bank)?( (ltd|limited))?$', '')
$$;

-- Card.bankKey is always derived from bank, whoever writes the row.
ALTER TABLE "Card" ADD COLUMN "bankKey" TEXT NOT NULL DEFAULT '';
UPDATE "Card" SET "bankKey" = normalize_bank_name("bank");

CREATE FUNCTION set_card_bank_key() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW."bankKey" := normalize_bank_name(NEW."bank");
  RETURN NEW;
END
$$;

CREATE TRIGGER card_bank_key BEFORE INSERT OR UPDATE ON "Card"
FOR EACH ROW EXECUTE FUNCTION set_card_bank_key();

-- A shared limit belongs to one user and one bank. Existing groups take the
-- bank of a member; a group that already mixes banks or users makes the
-- foreign key below fail, which rolls this whole migration back.
DELETE FROM "SharedLimit" s WHERE NOT EXISTS (SELECT 1 FROM "Card" c WHERE c."sharedLimitId" = s."id");
ALTER TABLE "SharedLimit" ADD COLUMN "bankKey" TEXT;
UPDATE "SharedLimit" s SET "bankKey" = (SELECT min(c."bankKey") FROM "Card" c WHERE c."sharedLimitId" = s."id");
ALTER TABLE "SharedLimit" ALTER COLUMN "bankKey" SET NOT NULL;

ALTER TABLE "Card" DROP CONSTRAINT "Card_sharedLimitId_fkey";
CREATE UNIQUE INDEX "SharedLimit_id_userId_bankKey_key" ON "SharedLimit"("id", "userId", "bankKey");
ALTER TABLE "Card" ADD CONSTRAINT "Card_sharedLimitId_userId_bankKey_fkey"
  FOREIGN KEY ("sharedLimitId", "userId", "bankKey") REFERENCES "SharedLimit"("id", "userId", "bankKey")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Exactly one limit applies to a card: its own, or the shared one.
ALTER TABLE "Card" ALTER COLUMN "creditLimitPaise" DROP NOT NULL;
UPDATE "Card" SET "creditLimitPaise" = NULL WHERE "sharedLimitId" IS NOT NULL;
ALTER TABLE "Card" ADD CONSTRAINT "card_own_or_shared_limit_check"
  CHECK (("creditLimitPaise" IS NULL) = ("sharedLimitId" IS NOT NULL));
ALTER TABLE "Card" ADD CONSTRAINT "card_credit_limit_positive_check" CHECK ("creditLimitPaise" > 0);
ALTER TABLE "SharedLimit" ADD CONSTRAINT "shared_limit_positive_check" CHECK ("limitPaise" > 0);
