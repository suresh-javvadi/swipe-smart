BEGIN;

CREATE TYPE "CardNetwork" AS ENUM ('VISA', 'MASTERCARD', 'RUPAY', 'AMEX', 'DINERS_CLUB', 'OTHER');

-- Card.network: brand new column, nothing to preserve.
ALTER TABLE "Card" ADD COLUMN "network" "CardNetwork";

-- CardProduct.network existed as free text (only ever set via the
-- Catalogue UI's fixed list of labels). Converted in place, mapping each
-- known label to its enum value; any other non-null text becomes OTHER
-- rather than being silently dropped, and NULL stays NULL.
ALTER TABLE "CardProduct" ADD COLUMN "network_new" "CardNetwork";
UPDATE "CardProduct" SET "network_new" = CASE
  WHEN network ILIKE 'visa' THEN 'VISA'::"CardNetwork"
  WHEN network ILIKE 'mastercard' THEN 'MASTERCARD'::"CardNetwork"
  WHEN network ILIKE 'rupay' THEN 'RUPAY'::"CardNetwork"
  WHEN network ILIKE 'american express' THEN 'AMEX'::"CardNetwork"
  WHEN network ILIKE 'diners club' THEN 'DINERS_CLUB'::"CardNetwork"
  WHEN network IS NOT NULL THEN 'OTHER'::"CardNetwork"
  ELSE NULL
END;
ALTER TABLE "CardProduct" DROP COLUMN "network";
ALTER TABLE "CardProduct" RENAME COLUMN "network_new" TO "network";

COMMIT;
