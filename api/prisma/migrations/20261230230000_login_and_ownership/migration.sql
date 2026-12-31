-- One transaction: any failure below undoes all of it (see CLAUDE.md).
BEGIN;

-- ---------- Sessions ----------
-- Only a SHA-256 hash of the session token is kept. A session that is gone
-- is revoked: logout, logout-all and a password reset delete rows.
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_idx" ON "Session"("userId");
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------- One-time owner claim ----------
-- At most one row: the pre-login placeholder user waiting to be claimed.
-- No row (a fresh database) means there is nothing to claim.
CREATE TABLE "OwnerSetup" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "userId" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3),

    CONSTRAINT "OwnerSetup_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OwnerSetup_single_row" CHECK ("id" = 1)
);
CREATE UNIQUE INDEX "OwnerSetup_userId_key" ON "OwnerSetup"("userId");
ALTER TABLE "OwnerSetup" ADD CONSTRAINT "OwnerSetup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "OwnerSetup" ("userId")
SELECT "id" FROM "User" WHERE "email" = 'owner@swipesmart.local' AND "passwordHash" IS NULL;

-- A finished claim can never be undone or repeated, whatever the application does.
CREATE FUNCTION protect_owner_setup() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'OwnerSetup cannot be deleted';
  END IF;
  IF OLD."claimedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'The owner account has already been claimed';
  END IF;
  IF NEW."userId" <> OLD."userId" THEN
    RAISE EXCEPTION 'OwnerSetup cannot point to another user';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER owner_setup_protected BEFORE UPDATE OR DELETE ON "OwnerSetup"
  FOR EACH ROW EXECUTE FUNCTION protect_owner_setup();

-- ---------- Card product names: unique per user, and among built-in products ----------
DROP INDEX "CardProduct_bank_name_key";
DROP INDEX "CardProduct_bankKey_nameKey_key";
-- NULL owners never collide here, so built-in products need their own index.
CREATE UNIQUE INDEX "CardProduct_ownerId_bankKey_nameKey_key" ON "CardProduct"("ownerId", "bankKey", "nameKey");
CREATE UNIQUE INDEX "CardProduct_builtin_bankKey_nameKey_key" ON "CardProduct"("bankKey", "nameKey") WHERE "ownerId" IS NULL;

COMMIT;
