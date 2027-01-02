# SwipeSmart

## Goal
A portfolio web app that tells me which credit card to use for a purchase, and tracks caps and offer uses.

## Keeping context
At the end of each session, update "Progress" and record any new decision in this file. Never put passwords, keys or card details here.

## Progress
- Done: features and stack finalised
- Done (27 Dec 2026): Step 1 built and verified --
  - npm workspaces monorepo: `web`, `api`, `packages/rules-engine`
  - NestJS API boots and reaches PostgreSQL (`GET /health` -> `{"status":"ok","db":"connected"}`)
  - React/Vite/Redux Toolkit web app builds, PWA manifest + service worker generate
  - Prisma 7.10.1 pinned, `prisma-client` generator, `@prisma/adapter-pg` driver adapter,
    `DATABASE_URL`/adapter wiring lives in `api/prisma.config.ts` (no `url` in `schema.prisma`)
  - Approved 15-model schema migrated to real PostgreSQL 18, including the hand-added
    `RewardAccrual` CHECK constraint (Prisma 7 has no `@@check` in `schema.prisma`)
  - Seed data loaded for SBI SimplyCLICK, HDFC MoneyBack+, Axis My Zone (3 CardProduct,
    15 Category, 16 Merchant, 2 CapGroup, 36 RewardRule, 2 Offer, 3 PointValue rows);
    `api/prisma/seed.ts` wipes-and-reloads the catalogue only, never user data
  - `packages/rules-engine`: 46 passing Jest tests covering credit calculations, split
    payments, reward caps (incl. exclusions and cap-straddling), refunds, and offers
  - NestJS pinned to 11.2.15 (CommonJS) -- 12.x ships ESM-only and breaks Jest/ts-jest
    interop; discovered this empirically, not from docs
- Done (27 Dec 2026): full read-only Phase 1 audit, then remediation of every confirmed
  bug it found, each change tested and verified against real PostgreSQL before being
  called done --
  - **A1 (date normalization)**: a native JS `Date` (what Prisma always returns for a
    `@db.Date` column) silently broke date comparisons in the rules engine instead of
    throwing, because `Date < "YYYY-MM-DD"` compares a timestamp against `NaN` and any
    comparison with `NaN` is `false` -- confirmed to make expired rules look valid and
    real charges vanish from `calculateOutstanding`. Fixed by adding
    `packages/rules-engine/src/dates.ts` (`toIsoDate()` to convert a Prisma `Date` at the
    boundary, `assertIsoDate()` to fail loudly otherwise) and wiring `assertIsoDate` into
    every date-sensitive entry point: `ruleMatches`/`periodStart` (`caps.ts`),
    `isOfferValidOn`/`periodKey` (`offers.ts`), `calculateOutstanding` (`limit.ts`). No
    NestJS service passes real data across this boundary yet (Phase 1 feature modules
    aren't built), so there is no live call site to point to today -- the obligation is
    on whichever service reads a Purchase/Card/RewardRule/Offer date from Prisma next to
    call `toIsoDate()` first, every time.
  - **A2 (seed safety)**: `api/prisma/seed.ts` used to wipe every catalogue table with
    plain `deleteMany()` calls and recreate with `create()` -- not atomic, and would fail
    outright (partial, broken catalogue) the first time it's rerun after a real
    `Card.productId` references a `CardProduct`, since that FK is `onDelete: Restrict`.
    Rewritten to upsert every row (natural `@@unique` keys where the schema has one;
    deterministic human-readable `id` strings for `RewardRule`/`Offer`, which have none)
    inside one `prisma.$transaction`. Verified in a throwaway database (never against
    `swipesmart`): ran from scratch, reran, inserted a fake Card referencing a seeded
    CardProduct and reran again -- catalogue row counts and the fake Card were both
    unchanged every time. Separately proved, with a deliberate mid-transaction failure in
    a disposable script, that a real write earlier in the same `$transaction` is actually
    rolled back by this project's Prisma 7 + `@prisma/adapter-pg` stack, not merely
    assumed.
  - **A3 (offer selection)**: `bestCard.ts` picked the *first* offer matching the
    merchant regardless of whether it was eligible, so an expired or exhausted offer
    could hide a real one. Fixed to evaluate every offer for the merchant, keep only the
    eligible ones, and pick the largest discount. Covered by new tests: expired-then-
    eligible, several-eligible, and exhausted-then-eligible.
  - **A4 (reward rule validation)**: added `validateRuleSet()`
    (`packages/rules-engine/src/validateRuleSet.ts`), a pure function that flags two
    EARN rules on the same card product only when they share a priority *and* their
    validity windows overlap *and* their channel/merchant/category conditions could
    both match one real purchase -- rules that merely share a priority but can never
    both match (different merchants, non-overlapping dates, opposite channels) are not
    flagged. `seed.ts` now calls it before committing and aborts (rolling back) if it
    finds anything; the current seed data passes with zero overlaps.
  - `packages/rules-engine` grew from 46 to 79 passing Jest tests (33 new: date-object
    rejection across all four modules, offer-selection, `validateRuleSet`).
  - Removed the hardcoded `POSTGRES_PASSWORD: localdev` from the committed
    `docker-compose.yml`; it now reads `${POSTGRES_PASSWORD}` from a root `.env`
    (gitignored; `.env.example` committed). The already-running `swipesmart-db`
    container keeps its original password until it is next recreated -- this was a
    config-source fix only, nothing was restarted.
  - `npm audit`: 25 vulnerabilities (21 moderate, 4 high), all in build/test tooling, not
    the deployed app's runtime path (Jest, Babel's test-coverage glob matching,
    `@nestjs/cli` schematics, `vite-plugin-pwa`'s Workbox glob matching, Prisma's CLI
    config validator, and a MySQL driver Prisma pulls in for multi-engine support that
    this project never uses since it's on PostgreSQL). Checked every fix path: every
    single one requires either `npm audit fix --force` (a major, breaking bump of
    `@nestjs/cli` or `vite-plugin-pwa`) or `prisma@8.0.1`. Both are explicitly off-limits
    right now, so **no dependency was changed**; this needs a deliberate, separately-
    approved major-version upgrade later, not a routine fix.
- Known limitations, carried forward to the next relevant work (not fixed now --
  no code changes were made for these; see audit report for full detail):
  - No index on `Purchase.merchantId` or `Transaction.cardId` alone (only the composite
    `[cardId, createdAt]`); fine at today's data volumes, worth adding when the
    transactions feature module's real query patterns are known.
  - No DB-level CHECK constraints for `amountPaise`/`totalAmountPaise`/`creditLimitPaise`
    non-negativity; relying on service-layer validation once those endpoints exist.
  - `main.ts`'s `ValidationPipe` has no `forbidNonWhitelisted`, and `enableCors()` is
    wide open with no options -- deliberately left as-is; tighten both **when building
    the first real write endpoints**, not before (nothing to misuse yet).
  - No endpoints exist yet, so there's no user-ownership check to audit today -- but
    every future query that reads or writes Card/Purchase/Transaction/etc. **must**
    filter by the authenticated user's own cards; do not add a query that trusts a
    client-supplied id without that check.
- Done (27 Dec 2026): **Cards Management** (first Phase 1 feature module) --
  - Backend: `api/src/cards/` (controller, service, create/update DTOs), full CRUD except
    user-ownership is enforced in the WHERE clause of every query/mutation itself, not a
    separate check. Create/list/update/archive; hard delete is also exposed and blocked
    (409, not a raw DB error) when the card has transaction or payment history, per
    CLAUDE.md's "use archivedAt instead" rule. Available credit/outstanding/utilisation
    are computed on every read via `packages/rules-engine`'s `limit.ts` functions from
    this card's real Transaction/CardPayment/Refund rows (there are none yet -- no
    Purchases module exists -- so today every card simply shows its opening balance
    until that module lands); every Prisma `Date` is converted with `toIsoDate()` first.
  - **No login yet, but ownership had to be real**: added `CurrentUserService`
    (`api/src/users/`), a single-user stand-in that lazily creates/reuses one `User` row
    (`owner@swipesmart.local`) and is injected everywhere a real auth-derived user id
    would be. Every future module should use it the same way; when "Login (last)" is
    built, only this one service's body changes.
  - `main.ts`: added `app.setGlobalPrefix('api')` (so every route is `/api/...`, matching
    the frontend's existing Vite proxy) -- **`GET /health` is now `GET /api/health`**.
    Also tightened `ValidationPipe` (`forbidNonWhitelisted: true`) and scoped CORS to the
    Vite dev origin, both explicitly deferred from the Phase 1 audit until "the first
    real write endpoints" existed -- they now do.
  - Fixed `api/prisma.config.ts`'s real (not cosmetic) type error: Prisma 7.10.1's actual
    `PrismaConfig` type has no `migrate` field at all, so the driver-adapter hook that
    used to live there was dead config the CLI silently ignored. Removed; verified
    `prisma migrate status` reports identically before and after.
  - Frontend: `web/src/features/cards/` -- listing screen, create/edit form (one
    component, reused for both), archive button, loading/empty/validation/server-error
    states, RTK Query (`cardsApi.ts`) wired into the store. Driven live with Playwright
    (not just loaded): empty state, a validation error, create, edit, archive, and the
    "show archived" toggle all work, zero console errors. Money is entered/shown in
    rupees and converted to/from integer paise at the form boundary only.
  - 21 new NestJS tests (`cards.service.spec.ts`, `cards.controller.spec.ts`), all
    mocked (no e2e/real-DB test suite exists yet). Verified live against the real dev
    database by hand (curl + Playwright) instead: create, list, update, productId
    linked to a real seeded CardProduct, productId rejected when invalid, archive,
    re-archive conflict, archived-filter toggle, hard delete, delete blocked by history,
    unknown-id ownership path -- all behaved as expected, then cleaned up (no test data
    left in the real `swipesmart` database).
  - Known gaps, not fixed now: no auth guard exists (`CurrentUserService` is the only
    gate); `withFinancials` does one query per card (N+1), fine at Phase 1's scale;
    there's no UI for linking a card to a catalogue `CardProduct` (the backend supports
    `productId`, verified via curl, but the task's frontend field list didn't ask for
    it); no UI for hard delete (API supports it; only archive is exposed).
- Done (27 Dec 2026): **Purchases, Transactions and Best-Card Recommendations** (second
  Phase 1 feature module) --
  - Backend: `api/src/transactions/` -- a new shared, **no-controller** `TransactionsService`
    (per CLAUDE.md's "no isolated transaction-leg deletion": there is deliberately no
    route that can touch a Transaction on its own). It is the one place that turns a
    card's real Transaction/CardPayment/Refund/RewardRule/CapGroup/Offer rows into
    `@swipe-smart/rules-engine` inputs, converting every Prisma `Date` with `toIsoDate()`
    at the boundary. `CardsModule` was refactored to call it too (`withFinancials` no
    longer inlines its own Prisma queries), verified to leave all 21 existing Cards tests
    passing unchanged.
  - Backend: `api/src/purchases/` -- full CRUD (create/list/get/edit/delete) plus a
    read-only `POST /purchases/recommend` that never writes anything. Every card in a
    purchase's legs must belong to the current user (ownership checked in the query
    itself, same pattern as Cards); `sum(legs.amountPaise) === totalAmountPaise` is
    enforced before any write; a card may not appear twice in one purchase's legs (a
    deliberate Phase 1 simplification -- avoids needing within-purchase sequential
    cap-usage math for two legs on the same card); available credit is checked per leg
    before the purchase is accepted; an edit replaces the whole leg set (delete + recreate
    inside one `$transaction`), never patches a leg in place, per CLAUDE.md. Editing or
    deleting a purchase is blocked with 409 if any of its legs already has a refund
    recorded (no Refunds module exists yet, so this only protects against a future one's
    history). All reward/cap/offer math is keyed by `Purchase.date`, never by when the
    row was written, via the shared `TransactionsService`.
  - `POST /purchases/recommend` runs the exact same `TransactionsService.buildCardEvaluationInput`
    together with `@swipe-smart/rules-engine`'s `evaluateCard`/`rankCards`/`suggestSplit` that the real
    `create()`/`update()` write path uses, so a recommendation a user sees is guaranteed to
    match what actually gets recorded if they act on it. Only *actually eligible* offers
    ever contribute to a recommendation's discount (an expired or exhausted one scores 0),
    and a card that can't afford the purchase is ranked last with a "skipped" reason instead
    of silently hidden.
  - Added `api/src/catalogue/` (`GET /categories`, `GET /merchants`), a thin read-only
    listing over the existing approved Category/Merchant tables -- no new model, added
    only because the frontend's "merchant and category selection" requirement is
    otherwise impossible without exposing their names.
  - Known, accepted limitations (documented, not fixed): a RewardRule whose `rewardType`
    is `CASHBACK` is matched by `selectRule` but then skipped (no RewardAccrual row) --
    the engine only computes POINTS so far, and no seeded rule uses CASHBACK, so this
    can't surface today. `TransactionsService`'s read queries inside the write
    transaction's reward-computation step use the plain `PrismaService`, not the `tx`
    client passed into `$transaction` -- correct for this single-process, no-concurrency
    app and doesn't affect the atomicity of the writes themselves (which do go through
    `tx`), but would need fixing before this app ever ran with real concurrent writers.
  - 23 new `PurchasesService` tests (ownership, split payments, date handling, invalid
    allocations -- sum mismatch, duplicate card, over-credit, unowned/unknown card --
    refunds compatibility, and recommendation ranking/estimated-value/split-suggestion
    calculations) and 15 new `TransactionsService` tests (date conversion, excludePurchaseId
    filtering, the no-catalogue-link short-circuit, past-spend window math). All 60 api
    tests and all 79 rules-engine tests pass; both `api` and `web` build clean.
  - Frontend: `web/src/features/purchases/` -- purchase entry screen with merchant
    (auto-fills its default category) and category selects, one-or-many card selection
    with per-card split amount inputs, a "Show best-card recommendations" step that calls
    `/purchases/recommend` and shows each card's reason/points/discount/estimated value
    with a one-click "Use this card" or "Apply this split" shortcut, purchase history
    with edit/delete, loading/empty/validation/server-error states. `purchasesApi.ts`
    (RTK Query) invalidates the `Card` tag too on any write, so the Cards list's
    outstanding/available-credit figures refresh automatically. Driven live with
    Playwright against two real seeded-product cards (SBI SimplyCLICK, Axis My Zone):
    empty state, validation, a single-card purchase (verified 80 pts earned), a split
    payment across both cards, a rejected mismatched split, an edit, and deletes -- zero
    console errors, Cards' outstanding figures confirmed to update live throughout.
  - **Bug found and fixed during that Playwright run**: a stale validation message (e.g.
    "Pick a category.") stayed on screen even after the field was corrected, because
    errors were only cleared by a fully successful submit, not as fields changed. Fixed
    by deriving all field errors fresh from current state on every render (shown only
    once the user has attempted a submit or a recommendation fetch) instead of storing
    stale error strings in state.
  - Live-verified by hand against the real dev database (curl): single-card purchase
    with correct point math (10x Swiggy on SBI), a split payment across two cards with
    correct per-card point math, sum-mismatch/duplicate-card/unowned-card/over-credit
    rejections, an offer redemption with correct discount and monthly-use exhaustion
    (2/2 then rejected), `/recommend`'s ranking (an eligible offer correctly outranking a
    bare point rate) and split-suggestion when no single card affords the purchase, edit
    and delete -- then all test data was removed, confirmed back to a clean baseline
    (catalogue row counts unchanged, one stand-in `User` row, zero Cards/Purchases).
  - Known gaps, not built now: no manual offer-selection UI (the backend's `offerId`
    field is fully implemented and curl-verified, but the purchase form doesn't expose a
    picker for it yet -- same precedent as Cards Management's deferred `productId`-linking
    UI); refunds compatibility is only unit-tested (no Refunds module/endpoint exists yet
    to create a real one against, so the 409 guard couldn't be exercised live); no
    automated e2e/real-DB test suite -- all 83 new tests are mocked, matching this
    project's existing pattern.
- Done (27 Dec 2026): **financial-correctness review** of the Purchases/Transactions
  module before starting the next feature -- concurrency safety, cashback handling, and
  a refund-lifecycle design (schema review + written decisions, no Refunds module built
  yet) --
  - **Concurrency**: `TransactionsService`'s read methods (`getCardActivity`,
    `computeAvailableCredit`, `computeCardFinancials`, `buildCardEvaluationInput`,
    `latestPointValuePaise`, `purchaseHasRefunds`) now all take an optional trailing
    `client: PrismaService | Prisma.TransactionClient` (default `this.prisma`) so a
    caller can pass the open `tx` from its own `$transaction`, making every financial
    read consistent with the write it guards -- previously these always used the plain
    client even from inside a write transaction. `PurchasesService.create`/`update`/
    `remove` now run their entire validate-then-write sequence inside one
    `prisma.$transaction`, after taking real PostgreSQL row locks via three new
    `TransactionsService` methods, `lockCards`/`lockOffer`/`lockPurchase` (`SELECT ...
    FOR UPDATE`), in a **fixed global order -- Purchase (if any), then Cards (sorted
    ascending by id, one statement), then Offer (if any)** -- chosen so two concurrent
    requests can never lock in conflicting order and deadlock. **Chose pessimistic row
    locking over Serializable-isolation-with-retry**: row locks give deterministic,
    per-Card/per-Offer/per-Purchase blocking without the abort-and-retry complexity
    Serializable would add, and they compose simply with the "replace the whole leg set"
    edit model already in place. A `SET LOCAL lock_timeout = '5s'` plus a
    `$transaction({ timeout: 10_000, maxWait: 5_000 })` bounds how long a losing request
    waits; a timeout (Postgres `55P03`, surfaced by Prisma as `P2010`) is translated to a
    409 "please retry" instead of hanging or crashing with a raw DB error.
  - **Verified against real PostgreSQL, not just mocks** (the task explicitly required
    this): created a throwaway `swipesmart_concurrency_test` database on the same
    `swipesmart-db` container (never `swipesmart` itself; see "Local dev environment"
    below for how to recreate it) and added `api/src/purchases/purchases.concurrency.spec.ts`
    (run via `npm run test:concurrency`, excluded from the default `npm test` by
    `jest.config.cjs`'s `testPathIgnorePatterns` since it needs a real reachable DB) --
    two tests, each opening **two independent `PrismaClient` connections** (simulating
    two separate processes, not two calls in one event loop) and firing genuinely
    concurrent `PurchasesService.create()` calls via `Promise.allSettled`: (1) two
    purchases racing to each charge 70,000 paise to the same card with only a 100,000
    paise limit -- confirmed exactly one succeeds, the DB's final charged total never
    exceeds the limit, and the loser leaves zero Purchase/Transaction rows; (2) two
    purchases racing to redeem the same `usesPerMonth: 1` offer -- confirmed exactly one
    redemption row ever gets written, never two, and the loser again leaves no partial
    Purchase row. **Proved these tests actually catch the bug** (not passing vacuously):
    temporarily ran a disposable copy with `lockCards`/`lockOffer` stubbed to no-ops
    (deleted immediately after) and confirmed the overspend reproduces exactly as
    expected (140,000 paise charged against a 100,000 paise limit) -- then confirmed the
    real (locked) test passes twice in a row and leaves the throwaway database at zero
    rows afterward both times.
  - **Cashback**: was previously silently skipped (`writeLegsAndRewards` had `if
    (rule.rewardType !== 'POINTS') continue;`). Implemented properly, since the schema
    already fully supports it (`RewardRule.cashbackBps`, `RewardType.CASHBACK`,
    `RewardAccrual.cashbackPaise`, and its POINTS-xor-CASHBACK CHECK constraint were all
    already in place, just unused) -- rejecting it was not necessary.
    `packages/rules-engine`'s `computeEarning()` now branches on `rewardType`: cashback
    is `Math.floor(amountPaise * cashbackBps / 10000)` (integer paise, flat percentage,
    independent of `points`/`perAmountPaise`/`afterCapPoints`, which are POINTS-only
    concepts), capped at `min(fullCashback, capRemainingBefore)` when a cap applies.
    **Modeling limitation, not a bug**: a capped cashback rule has no "after-cap rate" --
    unlike POINTS' `afterCapPoints`, the schema has no equivalent field for cashback, so
    a capped cashback rule simply earns nothing once its cap is reached, every time,
    until the Refunds/caps UI work gives this a real second look. Also fixed a related,
    previously-unnoticed gap while touching this code: `CapGroup.unit` (`POINTS` |
    `PAISE`) existed in the schema but was silently dropped by the rules engine's
    `CapGroupInput` type and `buildCardEvaluationInput`'s mapping, so `capUsed()` always
    summed `pointsEarned` even for a paise-denominated cap -- now `capUsed()` sums
    `cashbackPaise` when `capGroup.unit === 'PAISE'`. `CardRecommendation`/`evaluateCard`/
    `rankCards` all now carry and value `cashbackPaise` too (already in paise, no
    point-value conversion, unlike `pointsEarned`).
  - `packages/rules-engine` grew from 79 to 87 passing Jest tests (8 new: cashback
    rounding/capping/zero-after-cap-exhaustion, a PAISE-unit `capUsed`, a cashback
    `evaluateCard`, a cashback-outranks-points `rankCards`). `api` grew from 60 to 68
    passing mocked tests (8 new: `lockCards`/`lockOffer`/`lockPurchase` unit tests, and
    assertions that `create`/`update`/`remove` actually call them in the documented
    fixed order) plus the 2 new real-database concurrency tests above (not part of that
    68). All green; both `api` and `web` builds clean.
  - **Refund lifecycle: reviewed and designed, deliberately NOT implemented yet** (the
    task asked for a design, not a Refunds module) --
    - Schema today: `Refund` (`transactionId`, `amountPaise`, `date`) links to one
      Transaction leg, never the whole Purchase, matching the existing "link a refund to
      its transaction" rule; nothing stops several `Refund` rows against the same leg
      (intended -- a leg can be returned in parts). **"Full" vs "partial" is not a
      stored flag anywhere**; it's derived as `sum(refunds for a transaction) ==
      transaction.amountPaise`. A future `RefundsService` must reject an over-refund
      (`sum(existing refunds) + new amount > transaction.amountPaise`) before insert --
      the schema itself does not prevent it.
    - **Available credit**: already correct and already tested --
      `calculateOutstanding()` (`limit.ts`) already subtracts refunds, dated by
      `Refund.date` (not the original purchase's date), giving back exactly
      `amountPaise` of available credit the moment a refund is recorded. No change
      needed here; confirmed by rereading the existing, already-passing tests.
    - **Historical reward accruals / reward reversal -- the real design gap**:
      `RewardAccrual` is a frozen, 1:1-per-Transaction snapshot, deliberately never
      rewritten when a `RewardRule` later changes -- but a refund is a different kind of
      event, not a rule edit, and the schema has no field to record a reversal without
      literally overwriting that frozen value, which would destroy the "what did this
      card actually earn at purchase time" record the table exists to preserve.
      **Decision**: follow the pattern `OfferRedemption.reversedAt` already uses --
      a future migration should add `reversedPointsEarned Int? @default(0)` and
      `reversedCashbackPaise Int? @default(0)` to `RewardAccrual`, written only by the
      Refunds module; `pointsEarned`/`cashbackPaise` themselves are never touched. Every
      live reward-cap/value calculation (`capUsed()` in `caps.ts`, and anything that sums
      `AccrualRecord`s) must then use `pointsEarned - reversedPointsEarned` (or the
      cashback equivalent) -- flagged here so this isn't missed when `caps.ts` is next
      touched for the Refunds module.
      - **Reversal amount -- UNVERIFIED, no bank source checked**: proportional to the
        refunded fraction of the leg, `floor(originalPointsEarned * refundAmountPaise /
        transaction.amountPaise)` (same floor-rounding direction used everywhere else in
        the engine). A full refund of a leg is just this at fraction 1 -- no special
        case needed. Real banks' actual reversal rounding/thresholds are not confirmed;
        same caveat class as the existing HDFC cap-scope note above -- treat as a
        default to revisit, not a confirmed bank rule.
    - **Offer-redemption reversal**: `OfferRedemption.reversedAt` already exists, unused.
      **Decision**: set it only when every leg of the Purchase is fully refunded (the
      whole purchase, not just one leg) -- `usesThisMonth()` in `offers.ts` already
      excludes reversed redemptions from the monthly count, so no engine change is
      needed there, only the future Refunds module's write path.
      **UNVERIFIED assumption**: a *partial* refund never reverses the redemption, even
      if the post-refund order value would now fall under the offer's `minSpendPaise` --
      the discount was granted against the order value at purchase time, and no source
      confirms whether real banks claw it back on a later partial return; the
      conservative "don't reverse on partial" choice was made to avoid inventing an
      unverified clawback rule.
    - **Purchase edit/delete restriction after a refund -- reviewed, kept as-is, now with
      the reasoning written down** (it already existed, just not explained): editing
      replaces the entire leg set (delete-then-recreate, per the "never patch one leg at
      a time" rule), and `Transaction -> Refund` is `onDelete: Cascade` -- so any edit or
      delete that touches a refunded leg would silently destroy that Refund's financial
      history. Blocking edit/delete whenever a Purchase has *any* refund, partial or
      full, on *any* one of its legs is therefore not a conservative placeholder; it is
      the only policy compatible with the already-approved "replace the whole leg set"
      and "no isolated leg deletion" rules. Loosening it to edit just the unaffected legs
      would mean abandoning one of those two rules -- not done here.
    - Cancelled orders (Phase 1's "refunds and cancelled orders give back limit, cap and
      offer use") are intended to be modeled identically to a refund -- a cancellation is
      just a same-day, 100%-of-amount `Refund` against every leg of the purchase, no
      separate entity needed.
  - No production data was touched; no commit or push was made; nothing in this review
    silently changed an existing reward or credit number -- cashback is new output, not
    a changed one (no seeded rule uses CASHBACK), and the `CapGroup.unit` fix only
    matters once a CASHBACK rule with a PAISE cap exists, which none do yet.
- Done (27 Dec 2026): **Cashback cap modeling, Refunds, and Card Payments** (third Phase 1
  feature module, plus the cashback-cap design the financial-correctness review called
  for) --
  - **Part 1 -- cashback cap modeling, implemented before any refund code**: added
    `RewardRule.afterCapBps` (migration `20261227172054_...`, `Int @default(0)`, NOT
    NULL) -- CASHBACK's equivalent of `afterCapPoints`. Default 0 keeps this project's
    original behavior (nothing earned after the cap) as an explicit, per-rule choice
    rather than a hardcoded assumption, since banks are not assumed to share one cap
    interpretation. `computeEarning()` (`caps.ts`) now splits a cap-straddling CASHBACK
    leg exactly like it already did for POINTS: the portion up to the cap's remaining
    room earns the full rate, the rest earns `afterCapBps` (0 unless the rule says
    otherwise). Added `validateRewardRuleShape()` (new file,
    `packages/rules-engine/src/validateRewardRuleShape.ts`) -- a pure per-rule check,
    wired into `seed.ts` alongside the existing `validateRuleSet()` call, that **rejects
    a rule configuration this engine cannot compute correctly instead of silently
    miscalculating it**: a CASHBACK rule pointed at a POINTS-unit `CapGroup` (or vice
    versa) -- the concrete bug this catches, since `capUsed()` would otherwise silently
    sum the always-zero opposing field and the cap would never trigger -- plus any
    nonzero "wrong reward type" field (e.g. a POINTS rule with `cashbackBps` set) and
    `afterCapBps` set without a `capGroupId`. Current seed data has zero CASHBACK rules,
    so this passes trivially today; it exists for the first real one. Existing POINTS
    behavior is untouched -- the POINTS branch of `computeEarning` was not touched at
    all, and the full pre-existing POINTS test suite passes unchanged.
  - **Part 2 -- Refunds** (`api/src/refunds/`, new module; schema migration above also
    added `RewardAccrual.reversedPointsEarned`/`reversedCashbackPaise`, both
    `Int @default(0)`, per the design already written down in this file's earlier entry)
    -- `POST /refunds` (transactionId, amountPaise, date) and `GET /refunds?transactionId=`
    (history, ownership-scoped). Implements every item the design called for: partial
    and full refunds (derived, never a stored flag: "full" = cumulative refunds on that
    leg equal its `amountPaise`); `sum(existing refunds) + new amount > leg.amountPaise`
    is rejected with 400 before any write; ownership checked the same way as every other
    module (the transaction's card must belong to the current user); available credit
    needed no change (`calculateOutstanding` already subtracted refunds correctly, as
    the review's Part 3 confirmed and tested); the original `RewardAccrual.pointsEarned`/
    `cashbackPaise` are **never** touched -- only the separate `reversedPointsEarned`/
    `reversedCashbackPaise` fields are written, **recomputed from scratch on every
    refund against that leg** (`floor(original * cumulativeRefundedPaise /
    leg.amountPaise)`, clamped to the original, never incremented, so repeated partial
    refunds never accumulate rounding drift); `OfferRedemption.reversedAt` is set only
    when **every** leg of the whole Purchase ends up fully refunded, never on a partial
    refund of one leg (the UNVERIFIED-assumption policy this file already documented);
    every API response carries the reversal under field names and a note that say
    explicitly **"Estimated reversal... not confirmed by the bank"** -- per the task's
    "distinguish estimated from bank-confirmed" requirement, this is never presented as
    a confirmed figure. The pre-existing "any refund blocks edit/delete" 409 guard in
    `PurchasesService` needed **zero changes** -- confirmed, not just assumed, both by a
    live curl check (refund then blocked edit and delete, both 409) and by a dedicated
    real-Postgres concurrency test (below).
  - **Concurrency for refunds**: added `TransactionsService.lockTransaction` (`SELECT
    ... FOR UPDATE` on the `Transaction` row), extending the existing fixed global lock
    order with Purchase still first: `RefundsService.create` locks the Purchase, then
    this one Transaction leg, inside one `$transaction` (via a new shared helper,
    `api/src/common/locked-transaction.ts`, extracted from `PurchasesService`'s existing
    `runLocked`/lock-timeout-to-409 logic so Refunds and Card Payments reuse it
    verbatim -- `PurchasesService` itself was **not modified**, to avoid any risk to
    already-approved, already-tested code). Locking Purchase before the leg means a
    concurrent refund and a concurrent purchase edit/delete always serialize in the same
    order and can never deadlock.
  - **Part 3 -- Card Payments** (`api/src/card-payments/`, new module, no schema change
    needed -- `CardPayment` already existed) -- full CRUD: `POST /card-payments`
    (cardId, amountPaise, date), `GET /card-payments?cardId=`, `PATCH /card-payments/:id`,
    `DELETE /card-payments/:id`, all ownership-checked. Edit/delete row-lock the specific
    `CardPayment` first (new private lock inside the service, same shared
    `runLocked` helper) so a concurrent edit and delete of the same payment serialize
    instead of racing. **Create deliberately takes no lock**: a payment only ever
    reduces outstanding, so two concurrent payments can never cause an overspend-style
    invariant violation the way a purchase or offer redemption can -- there is nothing
    for a lock to protect there, and CLAUDE.md records this reasoning rather than
    leaving it to be rediscovered. Outstanding/available-credit recalculation needed no
    engine change -- `TransactionsService.getCardActivity` already reads `CardPayment`
    rows into `calculateOutstanding`'s payment-subtraction term; confirmed live via curl
    (a payment immediately reduced a test card's `outstandingPaise` by exactly its
    amount, an edit changed it again, a delete reverted it).
  - **Verified against real PostgreSQL with genuinely competing requests** (not just
    mocks, matching the prior financial-correctness review's own standard): added
    `api/src/refunds/refunds.concurrency.spec.ts` (run via the existing
    `npm run test:concurrency`, excluded from the default suite) -- (1) two concurrent
    refunds racing against the same 10,000-paise leg, each for 6,000 paise: confirmed
    exactly one succeeds, the database's total refunded for that leg never exceeds the
    original amount, and the loser leaves no partial `Refund` row; (2) a refund racing a
    concurrent purchase delete on the very same purchase (the delete implemented inline
    in the test, mirroring `PurchasesService.remove`'s own lock-then-check sequence):
    confirmed exactly one of the two wins and the database ends up consistent with
    whichever one did -- never an orphaned refund, never a purchase missing its
    transaction row. **Proved both tests actually catch the bug they claim to** (not
    passing vacuously): ran a disposable copy with `lockPurchase`/`lockTransaction`
    stubbed to no-ops (deleted immediately after use) and confirmed the over-refund
    reproduces exactly as expected (12,000 paise of refunds recorded against a
    10,000-paise leg) before confirming the real, locked tests pass cleanly, twice in a
    row, leaving the throwaway database at zero rows every time.
  - 17 new `packages/rules-engine` tests (cashback after-cap split/exhaustion/rounding,
    a reversed-amount `capUsed` test, 13 `validateRewardRuleShape` tests) -- 87 to 104,
    all passing; rebuilt its `dist/` before touching `api` (the same cross-package
    staleness trap from the prior review -- `api`'s own `tsc` cannot see a rules-engine
    source change until its `dist/` is rebuilt). 24 new `api` tests (1 `lockTransaction`
    unit test, 14 `RefundsService` tests, 9 `CardPaymentsService` tests) -- 68 to 92, all
    passing, plus the 2 new real-database concurrency tests above (not part of that 92,
    matching how the Purchases-milestone concurrency tests were already counted
    separately). Both `api` and `web` builds clean; `packages/rules-engine` builds clean.
  - **Live-verified by hand against the real dev database (curl)**, using throwaway test
    cards/purchases cleaned up immediately after, exactly like every prior milestone: a
    partial refund (confirmed `outstandingPaise` dropped by exactly the refund amount),
    an over-refund correctly rejected (400), a refund correctly blocking a subsequent
    purchase edit and delete (both 409, unchanged behavior), refund history listing, a
    full refund on a real SBI/Axis-catalogue-linked purchase with an active offer
    (confirmed `pointsEarned: 12` untouched, `reversedPointsEarned: 12` written
    separately, and `OfferRedemption.reversedAt` set, all by direct SQL inspection, not
    just the API response), a card payment reducing outstanding, its edit and delete,
    and card-payment ownership/validation rejections (unowned card, negative amount) --
    then all test data removed and the real database confirmed back to its exact prior
    baseline (1 `User`, the one pre-existing real `Card`, zero everything else).
  - Known gaps, not built now: no frontend for Refunds or Card Payments -- this task's
    own requirement list was backend-only (ownership, validation, atomicity, concurrency,
    recalculation), unlike the Purchases milestone's explicit frontend ask, so none was
    added, per "do not add unrelated features"; no UI exists yet to show refund history
    or record a payment. `STATEMENT_CYCLE` cap periods remain unimplemented (unchanged
    from the Phase 1 audit). A capped CASHBACK rule still has no schema-level distinction
    between "this rule intentionally earns 0% after its cap" and "this bank's card
    actually behaves differently and nobody has modeled it yet" -- `afterCapBps: 0` reads
    the same either way; that ambiguity is inherent to a single numeric field and wasn't
    resolved further.
- Done (28 Dec 2026): read-only consolidated financial-integrity audit of the whole
  system (lifecycle tracing, invariant checks, concurrency review, reward-config
  review), followed by a fix pass for its three confirmed findings --
  - **H1 fixed**: `PurchasesService.create`/`update` now reject a purchase dated before
    any of its legs' cards' `openingDate` (`loadAndValidateCards`, `purchases.service.ts`)
    -- previously such a purchase was silently excluded from outstanding while still
    earning full rewards and consuming cap room, a real credit-limit bypass.
    `recommend()` applies the same rule, marking an ineligible card "skipped" instead of
    evaluating it. Separately, `RefundInput` gained a `purchaseDate` field (the
    underlying transaction's `Purchase.date`, populated in
    `TransactionsService.getCardActivity`); `calculateOutstanding` (`limit.ts`) now
    gates a refund's subtraction on that field, not the refund's own `date`, so a
    refund against a pre-opening-date charge can never reduce outstanding for a charge
    that was never added to it.
  - **H2 fixed**: `loadAndValidateCards`'s card lookup now filters `archivedAt: null`,
    matching `recommend()`, so a new Purchase can no longer be written against an
    archived card via `create`/`update`. Archived cards remain fully visible to every
    read path (history, refunds, card payments) -- only new Purchase writes are blocked.
  - **M1 fixed**: `computeEarning`'s CASHBACK cap-straddle split (`caps.ts`) no longer
    uses a floor-based inverse of the forward earning formula to find the capped
    portion's boundary (which could understate it and overcredit the after-cap
    remainder by a few paise); it now uses integer ceiling division
    (`ceilDiv`) to find the true minimal spend, then re-applies the forward formula and
    clamps to `capRemainingBefore` as a safety net for any out-of-range `cashbackBps`.
    POINTS' own branch was not touched.
  - M2 (nullable `RewardAccrual.ruleId`) is documented, not fixed -- see the Data
    model section's `RewardAccrual` bullet below.
  - `packages/rules-engine` grew from 104 to 116 passing tests (12 new: M1 regression +
    boundary/edge cases, two calendar-month-boundary `capUsed` tests, a refund
    `purchaseDate`-gating test, a `RefundInput.purchaseDate` date-normalization test).
    `api` grew from 92 to 101 passing tests (9 new: H1/H2 create/update/recommend
    coverage). All 4 real-Postgres concurrency tests (2 purchases, 2 refunds) still
    pass unchanged against the throwaway `swipesmart_concurrency_test` database, which
    read back at zero rows both before and after. `api`, `web` and `rules-engine`
    builds all clean. The real `swipesmart` database was touched only with read-only
    `SELECT`s throughout, confirmed unchanged (1 User, 1 Card, 0 Purchase,
    3 CardProduct, 36 RewardRule, 2 Offer). No commit or push was made.
  - Not done, by design (out of this task's scope): `STATEMENT_CYCLE` caps remain
    unimplemented (a design was proposed in the audit, not built); no frontend changes.
- Done (29 Dec 2026): **reward cap/offer-use tracking UI, CardProduct linking, bill due
  date, and Refunds/Card Payments frontends** -- backfilled into this file after the
  fact; this work was committed (`2d31233`) and pushed in an earlier session that ended
  without updating this Progress log, discovered and corrected this session --
  - **Cards: reward-cap and offer-use tracking** -- `CardsService.getUsage(id)`
    (`api/src/cards/cards.service.ts`) is a new read, not a write: for a card linked to a
    `CardProduct`, it recomputes today's cap usage and offer-redemption counts entirely
    from real rows via the same `TransactionsService.buildCardEvaluationInput` the
    best-card recommendation already uses, then `caps.ts`'s `capUsed()`/`capRemaining()`
    and `offers.ts`'s `usesThisMonth()` -- per CLAUDE.md's "do not store cap remaining"
    rule, nothing here is cached or stored. A card with no linked `CardProduct` simply
    returns empty caps/offers, not an error. Surfaced in the frontend as
    `web/src/features/cards/CardUsagePanel.tsx`, a toggleable panel per card.
  - **CardProduct linking** -- `Card.productId` can now be set/cleared from the Cards
    add/edit form itself (previously backend-only, curl-verified, with no UI, per the
    Cards Management milestone's documented gap). `UpdateCardDto.productId` changed from
    `string | undefined` to `string | null | undefined` so "leave unchanged" (omitted)
    and "unlink the product" (explicit `null`) are both expressible; `@IsOptional()`
    treats both the same way for validation, and the service only re-validates the
    product exists when a truthy id is actually given.
  - **Bill due date** -- added `packages/rules-engine/src/billing.ts`
    (`nextDueDate(dueDay, asOfDate)`, `daysUntilDue(asOfDate, dueDate)`), pure date-only
    functions (no Prisma/NestJS). A due day past a short month's end (e.g. 31 in
    February) clamps to that month's real last day. Every card now shows **two separate
    dates**, not one: `nextBillDate`/`daysUntilBill` (from `Card.billingDay`) and
    `nextDueDate`/`daysUntilDue` (from `Card.dueDay`), computed independently against
    today so a due day earlier in the calendar than the billing day (e.g. bill on the
    21st, due on the 10th of the following month) isn't misread as "not generated yet".
  - **Seed data**: added two more catalogue products, **Swiggy Ornge (HDFC)** and
    **Yes Bank PaisaSave** (3 CardProduct -> 5), both cashback-based (no `PointValue`
    row needed). Both carry the same "collected from review sites, unverified against
    the bank's own page" caveat as every other seeded product in this file --
    specifically: Swiggy Ornge's Rs 1,500/month cap is modeled as applying only to the
    Swiggy-app 5% bonus, not the separate uncapped "other online" 5% rate (one source
    splits them, another gives one combined figure -- a guess, not a confirmed HDFC
    rule); PaisaSave's "6% dining+travel, Rs 3,000/month combined cap" models the
    post-December-2025-relaunch structure only, and needed a brand-new `Dining` category
    (distinct from the existing `Food Delivery` category, since every source described
    PaisaSave's bonus as dine-in spend, not delivery-app spend).
  - **Frontend**: added `web/src/features/refunds/` (record a refund against a
    transaction leg, history list) and `web/src/features/card-payments/` (create/edit/
    delete a card payment) -- the first UI for either module; both existed backend-only
    before this (see the Refunds/Card Payments milestone's documented gap). Both wired
    into the app shell's navigation alongside Cards/Purchases.
  - `packages/rules-engine` grew to include `billing.ts`'s tests (`billing.test.ts`);
    `api` grew by 12 tests for `CardsService.getUsage` (`cards.service.spec.ts`) -- both
    counts are folded into the current totals quoted elsewhere in this file, since the
    exact before/after split was never recorded at the time.
- Done (29 Dec 2026): **Tailwind CSS visual redesign** of the whole web app, plus two
  small backend additions the new purchase form needed -- a full restyle, not a logic
  change --
  - Installed Tailwind CSS v4 via the `@tailwindcss/vite` plugin (not the old
    `tailwind.config.js`/PostCSS setup); `web/src/index.css` now starts with
    `@import "tailwindcss";` plus a small `@theme` override and a few base-layer tweaks
    (scrollbar styling, 16px input font floor to stop iOS auto-zoom, tap-highlight
    removal). A shared UI kit (`web/src/components/ui.tsx`: `Button`, `Field`, `Input`,
    `Select`, `Card`, `Badge`, `PageHeader`, `EmptyState`/`ErrorState`, `Skeleton`,
    `ProgressBar`, `BankAvatar`, `CreditCardFace` -- a deterministic gradient "plastic
    card" visual per bank name --, `Combobox` -- searchable select with an optional
    "add a new one" create flow --, `StepHeading`, `SegmentedControl`) and a small inline
    SVG icon set (`web/src/components/icons.tsx`, no icon-library dependency) back every
    screen now.
  - App shell (`web/src/app/App.tsx`) rebuilt as a left sidebar on desktop / bottom tab
    bar on mobile. **Purchases is now the default/first tab**, not Cards -- a new user
    checks what to buy far more often than they manage cards. Purchases itself guards
    against a brand-new user with zero cards (a prompt to add one first, before any
    purchase form is usable).
  - Cards screen now renders each card as an actual plastic-credit-card-styled tile
    (`CreditCardFace`) in a responsive grid, not a plain list row.
  - Purchase form reworked into three clearly-numbered steps (amount+channel+merchant/
    category, check recommendations, pick card(s) to pay with) and reduced to only the
    fields a purchase actually needs: **the Date field is hidden entirely when creating
    a new purchase** (always today; only shown when editing an existing one), and a Note
    field stays collapsed behind "+ Add a note" unless already set. The amount input
    takes digits and a single decimal point only (sanitized on every keystroke, never
    relies on `type="number"`'s own validation) and is styled in a large monospace
    numeral font for a "digital display" look -- needed a real web font
    (`Inconsolata`, loaded via Google Fonts in `index.html`, wired in as `--font-mono` in
    `index.css`'s `@theme` block) because every OS's own fallback "monospace" generic
    font looked inconsistent cross-platform (and JetBrains Mono, tried first, draws a
    dotted zero, not the slashed one wanted here -- Inconsolata's zero is slashed by
    default). The Tailwind utility also needed an explicit `!` (important) prefix on
    that one input's font-size classes, because the existing global
    `input, select, textarea { font-size: 16px; }` rule in `index.css` (added earlier to
    stop iOS auto-zoom) is an **unlayered** plain CSS rule, which in the cascade always
    outranks a plain (non-`!important`) Tailwind utility class regardless of selector
    specificity -- a real gotcha worth remembering anywhere else a Tailwind text-size
    utility is ever applied directly to an `<input>`/`<select>`/`<textarea>` in this app.
  - Deliberately confirmed with the user, not assumed: it's fine (by design) that
    checking a recommendation does **not** require saving a purchase -- a user may just
    want "what card should I use right now" without ever recording the purchase, so
    nothing forces every checked purchase into history.
  - Added two small, idempotent-by-name catalogue write endpoints so the new purchase
    form's Merchant/Category fields can add a brand-new one inline instead of being
    stuck with only what `prisma/seed.ts` pre-loaded: `POST /api/categories` and
    `POST /api/merchants` (`api/src/catalogue/`, plus new `CreateCategoryDto`/
    `CreateMerchantDto`). Both do a case-insensitive `findFirst` before `create` (not a
    unique-constraint-violation catch) since `Category.name`/`Merchant.name` are both
    already `@@unique`. This is a real, deliberate extension of the catalogue's
    previously-documented "read-only, only ever changed by prisma/seed.ts" rule --
    written down here so it isn't mistaken for an accidental violation of that rule
    later. Live-verified against the real dev database with curl (case-insensitive
    idempotency confirmed; a bogus `defaultCategoryId` correctly rejected with 400),
    then the test rows were deleted, confirmed back to baseline.
  - No automated tests were added for the two new catalogue endpoints -- `api` stays at
    113 passing tests (that count already includes the prior, separately-documented
    card-usage-tracking commit's 12 new tests, not these); the endpoints were verified
    live with curl instead (see above). `web`'s `tsc --noEmit` and `vite build` both
    pass clean.
  - Known gaps, not done now: no live in-browser verification was possible in this
    session (no browser/screenshot tool was available) for most of the redesign --
    checked at the code level (responsive breakpoints, cascade/specificity issues like
    the one above) and then corrected live against the user's own phone screenshots
    where something still looked wrong; a few rounds of mobile sizing (the hero amount
    field vs. the Online/Offline toggle sharing one row on a 320px screen) were tuned
    this way. No automated visual/E2E test suite exists for the frontend.
- Done (30 Dec 2026): **shared credit limit** (2+ cards drawing on one limit) -- added to
  Phase 1 at the user's explicit request, although the list was marked final --
  - `SharedLimit` (one user, one bank, `limitPaise`) has many cards via `Card.sharedLimitId`
    (migrations `20261230120000_add_shared_limit`, `20261230150000_shared_limit_integrity`).
  - Exactly one limit applies to a card: `Card.creditLimitPaise` is **null** while it is on
    a shared limit (CHECK constraint). Read limits through `TransactionsService`, never the
    column. The database also enforces same user and same bank (composite foreign key),
    limits above 0, and no deleting a SharedLimit that still has cards.
  - `Card.bankKey` is the canonical bank id, filled by a database trigger from `bank` via
    `resolve_bank_key()`: `normalize_bank_name()`, then the `BankAlias` table ("State Bank
    of India" = "SBI" = `sbi`). A bank not in the table gets `unlisted:<name>` and only
    matches itself. Adding an alias needs a migration that also re-keys existing `Card` and
    `SharedLimit` rows (see 20261230180000).
  - Available credit and utilisation = shared limit vs. the combined outstanding of every
    linked card, archived ones included. A card's own `outstandingPaise` stays its own.
    Split legs are checked as a sum and `suggestSplit` counts a shared limit once.
  - Link, unlink and change limit are their own endpoints (`/cards/:id/shared-limit...`).
    Unlinking needs an entered limit, repeated as confirmation; if own + remaining limits
    exceed the old shared limit, the exact increase must be confirmed too. PATCH
    `/cards/:id` refuses a limit for a linked card. An archived card that owes money cannot
    leave its group. Cards with an opening outstanding cannot be deleted.
  - Lock order is now Purchase, Cards, **SharedLimit**, Offer (`lockCards` takes the
    SharedLimit rows itself).
  - Card payment edits/deletes take the same Card + SharedLimit locks as purchases. They and
    balance corrections go through `TransactionsService.guardLimit`: leaving the limit more
    overspent than before is a 409 `OVER_LIMIT` unless `confirmOverLimit` is sent.
  - `openingOutstandingPaise`/`openingDate` are editable by PATCH only while a card has no
    activity, no shared limit and is not archived. After that, only
    `POST /cards/:id/opening-balance-adjustments` (reason required, kept in
    `OpeningBalanceAdjustment`) changes them, and the date cannot cross recorded activity.
  - Card lists and recommendations read one RepeatableRead snapshot (`readSnapshot`).
  - Prisma does not run a migration file in one transaction: each statement commits by
    itself, so a failure half way leaves the earlier ones applied. Put BEGIN/COMMIT in
    multi-statement migrations (20261230180000 does). If 20261230150000 ever fails on
    another database, undo its trigger, functions, index and `bankKey` columns by hand and
    restore `Card_sharedLimitId_fkey` before `migrate resolve --rolled-back` and retrying.
  - Tests: rules-engine 128, api 135, real-PostgreSQL 62
    (`shared-limit.concurrency.spec.ts` holds the shared-limit ones).
- Done (30 Dec 2026): **Axis NEO and card catalogue management** (moved into Phase 1 at the
  user's request) --
  - Axis NEO is seeded from Axis's own pages (see Seed data) and linked to the user's card.
  - `CardProduct.ownerId`: null is a **system** product, owned by `prisma/seed.ts` and
    read-only in the app (403); otherwise it is the user's own **custom** product. Bank and
    name are compared by `bankKey` + `nameKey` (filled by a trigger). A future
    `BankAlias` migration must re-key `CardProduct` too, not just `Card`/`SharedLimit`.
  - `seed.ts` (`seedCatalogue()`) only adds missing system rows. It never updates one: if an
    existing system row differs, it aborts and changes nothing. To change a system rate, set
    `validTo` on the old row in seed.ts (the one update it allows) and add a new row. It
    never looks at custom products, even one with the same bank and name.
  - API: `/catalogue/products` (`api/src/catalogue/card-products.*`). Every write locks the
    CardProduct row FOR UPDATE; purchases take it FOR SHARE (`lockCatalogue`). Lock order is
    now Purchase, Cards, SharedLimit, **CardProduct**, Offer.
  - History rule: a change to rates, exclusions or a used cap must start after the last
    purchase whose reward it could affect. Changing a rule ends the old row and adds a new
    one. A rule or offer some purchase used can be ended, never removed. `RewardAccrual` is
    never touched. Every write is kept in `CatalogueChange` with who, when, before and after.
  - Cap limits are dated (`CapLimitChange`), so one CapGroup keeps its usage when its limit
    changes. New versions of an offer share `Offer.seriesId`, so uses this month carry over.
  - `STATEMENT_CYCLE` caps now work: the cycle ends on the card's own billing day, and that
    day's spending counts towards that day's bill.
  - Default rule priority is by how specific it is: shop, then category, then the rest (within
    each, online-only or offline-only comes first). Overlapping rules of equal priority are refused.
  - Web: Catalogue tab (`web/src/features/catalogue/`). Each form shows a plain-language
    summary to confirm before saving (`ReviewForm`, `summary.ts`).
  - Limits: removing an upcoming change does not reopen the version it replaced; offer uses
    are counted per product, so two cards on one product share an offer's monthly uses.
  - Tests: rules-engine 132, api 152, real-PostgreSQL 90.
- Done (30 Dec 2026): **card network** -- `CardNetwork` enum (VISA, MASTERCARD, RUPAY, AMEX,
  DINERS_CLUB, OTHER; null = not specified) on `Card` and `CardProduct`
  (migration `20261230220000_add_card_network`, which converts the old free-text product value).
  - `Card.network` is the physical card's own network. `CardProduct.network` is only a default:
    the add-card form preselects it until the user picks one. The API never copies it, and
    changing a card's product never changes the card's network.
  - No reward, offer or recommendation logic reads it. Do not restrict an offer by network
    without verified terms that say so.
  - Tests: rules-engine 132, api 166, real-PostgreSQL 93.
- Done (31 Dec 2026): **login**, migrated and claimed by the owner (`api/src/auth/`,
  `web/src/features/auth/`, migration `20261230230000_login_and_ownership`) --
  - Email and password (scrypt), sessions in the `Session` table (only a SHA-256 of the token;
    30 days in total, 7 days unused). Deleting the row ends the session.
  - `AuthGuard` is app-wide: every route needs a login unless marked `@Public()`. Services get
    the user from `CurrentUserService`, which reads the verified session of this request and has
    no fallback user. Never accept a user id from the client.
  - Every write needs an `Origin` listed in `CORS_ORIGIN` and, when logged in, the session's
    CSRF token in `X-CSRF-Token`.
  - Phone at home: `ALLOW_LOCAL_NETWORK=true` also accepts private-network addresses on ports
    5173/5174 (`allowed-origins.ts`), and `COOKIE_SECURE=false` lets the cookie work over http.
    Both are for development on trusted Wi-Fi only; the first is ignored in production.
  - **Owner claim**: the pre-login `owner@swipesmart.local` user is claimed once with
    `npm run claim-owner` (from `api/`, while the API runs and `OWNER_CLAIM_SECRET` is set). The
    user keeps its id, so no other row changes. A trigger on `OwnerSetup` closes it for good.
    Registration is refused until then. The web app never handles the secret.
  - Forgotten password: `npm run reset-password` from `api/`. It ends all of that user's sessions.
  - Offer uses are counted per user (built-in products are shared). Row locks in
    `TransactionsService` name the user, so nobody can lock another user's rows.
  - Custom product names are unique per user, built-in ones among themselves by a partial index
    Prisma cannot express: keep it when a new migration is generated. A user cannot copy a
    built-in product's name.
  - A new route must be added to `auth.concurrency.spec.ts`, which lists all routes and fails
    otherwise; one that takes an id needs a cross-user case there.
  - Limits: emails are not verified, rate limits are in memory and per IP address (behind a
    proxy everyone shares one), shops and categories are shared by all users.
  - Tests: rules-engine 132, api 180, real-PostgreSQL 120.
- Done (1 Jan 2027): **better recommendations, part 1** (offer use, amount paid, recharges and
  movie tickets) --
  - `Purchase.totalAmountPaise` and its legs are what was **paid**. With an offer, the price before
    the discount is that plus `OfferRedemption.discountPaise`. Saving with `offerId` needs
    `orderValuePaise` (that price); the API recomputes the discount and refuses any other total.
  - Rewards, cap use and credit needed are all worked out on the amount paid (`payablePaise`).
  - The form ticks the chosen card's offer by default, for one card only (not a split), and looks
    it up even if "Check now" was never pressed. An edit keeps it: `excludePurchaseId` stops a
    purchase from using up its own offer.
  - An offer belongs to one shop, so `recommend` also returns `otherShops` (shops with the same
    default category whose offer beats the best pick; online only) and `blockedOffers` (offers
    running now that can't be used, and why).
  - District's "second ticket free" now means half the order up to Rs 200 (assumes 2 tickets). The
    old row, which gave Rs 200 off any order, ends 31 Dec 2026. Seed run on the real database 1 Jan 2027.
  - Tests: rules-engine 139, api 182, real-PostgreSQL 121.
- Done (1 Jan 2027): **card rates corrected from bank terms, and 6 built-in products added** --
  - Swiggy Ornge wrongly gave 5% on every online purchase. Wrong rows end 31 Dec 2026 and new ones
    start 1 Jan 2027, so December purchases keep what they earned. Same for MoneyBack+ and My Zone
    fixes. Details are under Seed data. Seed run on the real database 1 Jan 2027.
  - New: Amazon Pay ICICI (Prime, no Prime), RBL Paisabazaar Duet, IDFC FIRST Millennia, IndusInd
    EazyDiner (Platinum, Signature).
  - An EXCLUDE beats every EARN rule, even a shop's own. Where a shop must still earn inside a
    category that earns nothing, use a 0% EARN rule for the category instead (see Amazon Pay).
  - The card usage panel hides a cap once all its rules have ended.
  - In the real database: KFC and McDonald's moved to Dining, Rapido to Travel; unused categories Food,
    Dinner and Charges removed. Rules match the exact category, so avoid near-duplicates of a seeded one.
  - Limits: a rule has no minimum purchase, no birthday or abroad rate, and can't need a shop and a
    category together. Discounts are whole percents.
  - Not rechecked against bank terms: SBI SimplyCLICK, Yes Bank PaisaSave.
  - Tests: rules-engine 139, api 182, real-PostgreSQL 122.
- Done (1 Jan 2027): **repayment days in recommendations** --
  - `repaymentPeriod()` (`billing.ts`): the next statement on or after the purchase, then the first due
    date after that statement. Not the card's next due date, which can belong to an older bill.
  - A billing-day purchase counts on that day's bill (the shorter period), as STATEMENT_CYCLE caps do.
    `ifBoughtNextDay` says what waiting a day gives, only when it gives more.
  - "Best Card" (most savings) and "Longest Repayment" (most days, every tied card) are independent.
    Days only order cards whose savings are exactly equal, and never change a value. Cards equal on both
    are all Best Card (`bestCardIds`) and are listed by name, never in database order.
  - `recommend` returns `repayments` for every open card, so split legs have their own days. It is empty
    for a past purchase (before today in India, whatever the server's time zone).
  - In a split (suggested or the user's own) every card tied for the most days gets "Longest Repayment".
    The "I need more days to repay" switch only reorders the list, most days first; Best Card stays the
    same. It is off by default and not remembered. Both are web only (`Repayment.tsx`), and hidden for past purchases.
  - The purchase form's "today" is now the browser's date; it was UTC, a day behind until 5:30 am in India.
  - Tests: rules-engine 166, api 190, real-PostgreSQL 122.
- Done (2 Jan 2027): **prepared for an Oracle Always Free server** (not online yet) --
  - Chosen over Render + Neon because Render's free plan takes about a minute to wake. The server
    starts empty: built-in products come from the seed, and the owner adds their cards there. Steps are in
    `deploy/README.md` (creating the Oracle account: `deploy/ORACLE-SETUP.local.md`, not in git); the root `docker-compose.yml` is still only the development database.
  - One `app` container serves the API and the web build (`WEB_DIST`), behind Caddy, which does `https`.
    PostgreSQL has no public port, and the app logs in to it as a normal user, not as `postgres`.
  - `TRUST_PROXY=true` makes login limits count real visitors. Only set it where nothing but the proxy can
    reach the API. `ALLOW_REGISTRATION=false` closes sign-up (the default on the server, open in development).
  - Every update runs the migrations and the seed. `update.sh` does that before replacing the app, so a
    failure leaves the old version running. `docker compose up` alone would leave the app stopped.
  - The API sends the Content-Security-Policy (`app.setup.ts`): a new outside font, script or API must be added there.
  - Trial run on this computer passed, including restoring a real backup into it. Not tried: a real server,
    DuckDNS and a Let's Encrypt certificate.
  - Tests: rules-engine 166, api 190, real-PostgreSQL 126.
- Done (2 Jan 2027): **prepared for Google Cloud Run + Neon**, to use until Oracle has a free Ampere server (not online yet) --
  - Chosen over Render, which takes about a minute to wake. Same code and `Dockerfile`; only one of the two may be
    the live app. Steps: `deploy/CLOUD-RUN-SETUP.local.md`, not in git. Both are in Singapore.
  - `.github/workflows/deploy.yml` tests each push, then updates the database and deploys. It only tests while the
    `GCP_PROJECT_ID` variable is not set. Migrations must work with the old code, which is still live at that point.
  - The repository is public, so its Action logs are too: never print the database address or data in them.
  - The database address is only in Google's Secret Manager. It must be Neon's direct address, not the pooled one.
  - Don't add regular checks that touch the database: they would keep Neon awake and use up its free hours.
  - At most one copy of the app runs: it limits the bill, and the login limits are in that copy's memory.
  - `TRUST_PROXY=1` is an assumption for Cloud Run: check it once live.
  - Tests: rules-engine 166, api 190, real-PostgreSQL 127.
- Next: recommendation improvements still open: split payments that maximise rewards, a usage-warning
  tie-break, "better than your next card" in the reason
- Open questions: none

## Local dev environment
- PostgreSQL runs via `docker-compose.yml` at the repo root (container `swipesmart-db`,
  Postgres 18, db `swipesmart`, user `postgres`). The password comes from
  `POSTGRES_PASSWORD` in a root `.env` (gitignored; copy `.env.example` to make one --
  default value `localdev`, matching what the running container already has).
- **Host port is 5433, not 5432** -- a native Windows PostgreSQL service (not part of this
  project) already listens on 5432 on this machine, confirmed via `netstat`/`Get-Process`.
  `api/.env` points at `127.0.0.1:5433`. Don't remap this back to 5432 without checking
  that native service first.
- `npm install` at the repo root installs all three workspaces.
- `cd api && npx prisma migrate dev` applies schema changes; if the migration touches
  `RewardAccrual`, re-check the hand-added CHECK constraint at the bottom of the newest
  migration's `migration.sql` survives (Prisma's auto-diff doesn't know about it).
- `cd api && npx ts-node prisma/seed.ts` adds missing system catalogue rows (atomic -- safe to
  rerun at any time, including after real Cards reference the catalogue).
- `npm run test:concurrency` (from `api/`) runs real-PostgreSQL concurrency specs
  (`*.concurrency.spec.ts`, including all shared-limit and catalogue specs) against a
  **throwaway** database -- never `swipesmart`. Recreate it any time with:
  `docker exec swipesmart-db psql -U postgres -d postgres -c 'CREATE DATABASE
  swipesmart_concurrency_test;'` then, from `api/`:
  `DATABASE_URL="postgresql://postgres:localdev@127.0.0.1:5433/swipesmart_concurrency_test"
  npx prisma migrate deploy`. The spec file defaults to that same URL
  (`CONCURRENCY_TEST_DATABASE_URL` overrides it); it cleans up every row it writes, so
  the database should read back at zero rows after a run.

## Stack
- Frontend (`/web`): React, TypeScript, Redux Toolkit, Vite, installable PWA
- Backend (`/api`): NestJS, TypeScript, Prisma, PostgreSQL
- Rules engine (`/packages/rules-engine`): plain TypeScript, no NestJS or Prisma imports, tested with Jest

I know React and Express but I am new to NestJS. Explain NestJS concepts briefly as you use them.

## Rules
- Never store card numbers, CVV, expiry or OTPs.
- Store money as integer paise.
- Do not store "cap remaining". Calculate it from transactions.
- Reward rules have valid-from and valid-to dates.
- Every rules-engine change needs tests.

## Phase 1 (build only this for now)
This list is final. New ideas go into Phase 2 or later.
- Add, edit and remove cards
- Credit limit, available limit and usage warning
- Shared credit limit across 2 or more cards (added 30 Dec 2026)
- Card catalogue: add and manage card products, rules, caps and offers (added 30 Dec 2026)
- Best card with reason, and split-payment suggestion
- Transaction add, edit and delete
- Reward cap and offer-use tracking
- Bill payment entry
- Bill due date shown for each card (Card needs a due day)
- Refunds and cancelled orders give back limit, cap and offer use (link a refund to its transaction)
- Excluded categories such as fuel and rent earn nothing
- Offers have valid-from and valid-to dates; never suggest an expired one
- Login (last)

Phase 2: dashboard, missed benefits, SMS paste, statement upload, fee waiver and milestones, due date reminders, points balance and expiry, correcting points to match the bank.

Phase 3: cap and offer alerts, Gmail import, AI offer extraction, monthly summary.

Left out for now: EMI tracking, lounge tracking, RuPay UPI rewards, family or shared cards.

**Note for if this app is ever published for multiple users:** today a user's own card product
(e.g. "ICICI Amazon Pay") just encodes one rate they pick themselves (e.g. Amazon Pay ICICI's
5%/3%/2% split by Prime status -- a single user just enters whichever applies to them). A
shared/admin-managed catalogue product used by many users would need a real way to vary a rule
by a per-user attribute like Prime status, not a single fixed rate -- not designed yet.

Same issue for offers that apply to only one card network: `Card.network` is recorded, but every
card linked to a product still gets every offer on it. Fix (not built): an optional network on
Offer/RewardRule, unset meaning any network.

## Data model (approved, built -- see `api/prisma/schema.prisma`, 23 models)
- User, Card (billing day + due day, credit limit, opening outstanding + opening date, `archivedAt` for removal)
- Session (a logged-in browser), OwnerSetup (the one-time owner claim)
- SharedLimit (one credit limit used by several cards, via `Card.sharedLimitId`)
- OpeningBalanceAdjustment (audit record of every opening balance correction)
- Bank, BankAlias (canonical bank ids and the names people type for them)
- Purchase (one real-world buy: merchant/category/channel/date/`totalAmountPaise`) + Transaction
  (one card's leg of a Purchase -- exactly one for a normal buy, 2+ for a split payment)
- Refund (linked to a Transaction leg), CardPayment
- RewardAccrual (frozen snapshot of what a leg earned, so later RewardRule edits never
  rewrite history; CHECK constraint enforces POINTS xor CASHBACK population;
  `reversedPointsEarned`/`reversedCashbackPaise`, added for Refunds, are a separate,
  Refunds-module-only, always-estimated reversal amount -- the original
  pointsEarned/cashbackPaise are never rewritten by a refund either). `ruleId` is
  nullable in the schema, but every current write path always sets it (an accrual is
  only ever created when `selectRule` actually matched a rule) -- **no code writes a
  null `ruleId` today**. If a future feature ever does (e.g. Phase 2's "correcting
  points to match the bank", which implies a manual/corrective accrual with no backing
  rule), it is NOT automatically counted against any reward cap: `capUsed()` (`caps.ts`)
  explicitly skips any accrual with a falsy `ruleId`, and `buildCardEvaluationInput`'s
  own accrual query (`transactions.service.ts`) filters `ruleId: { in: ruleIds }`,
  which never even fetches such a row. That feature must decide and implement its own
  cap-accounting policy for a null-`ruleId` accrual (e.g. a manual correction that
  should still count toward the cap vs. one that deliberately shouldn't) -- do not
  assume the current silent exclusion is the right behavior for it without checking.
- CardProduct (the bank's catalogue entry, e.g. "SBI SimplyCLICK"; system or custom), Category, Merchant
- CapLimitChange (dated limits of a CapGroup), CatalogueChange (audit of custom product changes)
- CapGroup (shareable cap), RewardRule (EARN/EXCLUDE, `priority`, EXCLUDE always overrides
  EARN; `afterCapBps`, added for the cashback-cap review, is CASHBACK's per-rule
  equivalent of `afterCapPoints`, default 0)
- Offer, OfferRedemption (one per Purchase, `reversedAt` on full refund)
- PointValue (dated series, since the paise-per-point value is disputed in the seed notes)

## Credit limit (Phase 1, built)
- outstanding = openingOutstandingPaise + transactions (dated by `Purchase.date`) - card
  payments - refunds, each filtered to `>= Card.openingDate`. Available limit = credit
  limit - outstanding. Never stored, always calculated (`packages/rules-engine/src/limit.ts`).
- Don't recommend a card for more than its available limit; show why it was skipped, and
  consider it in split payments (`packages/rules-engine/src/bestCard.ts`).
- Utilisation = outstanding / limit; warn at/above `User.utilisationWarnPercent` (default 30).
- Credit limit is separate from reward caps (CapGroup).
- Reward-cap and offer-use-per-month calculations are keyed by `Purchase.date`, never by
  when the transaction was entered -- a backdated entry consumes the correct month's cap.
- Reward cap usage is always per-card, never pooled across cards sharing a CardProduct.
- Split-payment and refund/offer-reversal writes are atomic (one DB transaction); a
  Purchase's legs are edited as a complete replacement set, never patched one at a time,
  so `sum(legs.amountPaise) == Purchase.totalAmountPaise` can never be left violated.
- Deleting a Card with any transaction/payment history is blocked by the DB (`Restrict`);
  use `archivedAt` instead. Deleting a User only succeeds if none of their cards have
  history -- verified against real PostgreSQL, not assumed.

## Seed data
Collected 24 Dec 2026, partly from review sites. Verify against bank pages before relying on it.

**SBI SimplyCLICK** (1 point = 25 paise)
- 10 points per Rs 100: Apollo 24x7, BookMyShow, Cleartrip, Domino's, IGP, Myntra, Netmeds, Swiggy, Yatra, GyFTR, Tata CLiQ
- 5 points per Rs 100: other online
- 1 point per Rs 100: offline, and online after the cap
- Cap: 10,000 points per calendar month. Sources disagree on whether 10X shares it with 5X. Assume shared, and keep it configurable.
- No points: rent, government, gaming, wallet loads, fuel, cash, Flexipay

**HDFC MoneyBack+** (1 point = 20 paise; some sources say 25)
- 20 points per Rs 200: Amazon, Flipkart, Swiggy, BigBasket, Reliance Smart; cap 2,500 points per calendar month
- 2 points per Rs 200: other spends
- No points: fuel, rent, government, wallet loads
- No points either: gift cards, EMI, cash
- Checked 1 Jan 2027 against HDFC's terms of 15 May 2026: the cap covers only the 5 shops, and spending
  there past the cap earns nothing. Not modeled: groceries are also limited to 1,000 points a month.

**Swiggy Ornge HDFC** (cashback; from HDFC's terms of 15 Dec 2026)
- 5%: Swiggy; and online only, Amazon, Flipkart, Myntra, Nykaa, Ajio, Meesho, PharmEasy, Croma, Vijay Sales,
  Reliance Digital, Netflix, Hotstar, SonyLIV, BookMyShow, Uber, Ola, Cleartrip, Paytm Travel, EaseMyTrip,
  Ixigo, Yatra, Ibibo, and fashion, pharmacy, electronics, personal care and pet shops
- 1%: everything else, including insurance, groceries and recharges
- Caps per billing cycle: Rs 1,500 for all the 5% together, Rs 1,000 for the 1%
- Nothing: fuel, rent, government, wallet loads, education, gaming, gift cards, EMI, jewellery, cash
- Nykaa: 5% off Rs 1,000 or more, up to Rs 100, 2 uses per month
- Cleartrip: flights 6.35% (6% used), hotels 20%, each up to Rs 1,500
- **Not confirmed:** the Cleartrip rates (HDFC and Cleartrip differ) and whether every shop in the 5%
  categories counts (HDFC says "select merchants"). Not modeled: minimum Rs 249 for 5%, Rs 100 for 1%.

**Amazon Pay ICICI** (from ICICI's terms of 12 Oct 2026; Rs 1 per point, modeled as cashback)
- Amazon: 5% with Prime, 3% without (two products). Recharges and bills paid in Amazon: 2%. Others: 1%. No cap.
- Nothing: utilities and telecom outside Amazon, fuel, rent, education, tax, EMI, cash. Wallet loads are assumed.

**RBL Paisabazaar Duet** (from RBL's terms; not the paid Duet Plus)
- 1%, capped at Rs 500 per calendar month
- Nothing: fuel, wallet loads, government, insurance, education, EMI, cash, utilities (from RBL's example)

**IDFC FIRST Millennia** (1 point = 25 paise; from IDFC FIRST's page)
- Per Rs 200: 10 points on dining and travel, 1 on utilities, telecom, insurance and tolls, 3 on the rest
- No points: fuel, EMI, cash
- District: 25% off movies up to Rs 100, once a month, needs a transaction in the month before

**IndusInd EazyDiner** (from IndusInd's pages; point values from its worked examples)
- Platinum (1 point = 20 paise): 2 points per Rs 100; 0.7 on insurance, rent, utilities, government; no fuel.
  EazyDiner 20% off up to Rs 500, 3 a month. BookMyShow second ticket free up to Rs 200, once a month.
- Signature (1 point = 10 paise): per Rs 100, 10 points on travel, entertainment and shopping, 4 on the rest;
  no fuel or dining. EazyDiner 25% off up to Rs 1,000 (Rs 2,000 a month, modeled as 2 uses).

**Axis My Zone** (1 point = 20 paise)
- 4 points per Rs 200: eligible spends
- Swiggy: Rs 120 off orders of Rs 500 or more, 2 uses per month
- Movies on District: second ticket free up to Rs 200 per month (modeled as half of a 2-ticket order), needs Rs 25,000 spend in the previous 3 months
- No points: rent, wallet loads, fuel, government, EMI, utilities, telecom, insurance, gift cards, tolls, cash
- Cleartrip until 30 Nov 2027: same as NEO, with code CTAXISMYZONE

**Axis NEO** (1 point = 20 paise; from Axis's own terms, checked 30 Dec 2026)
- 1 point per Rs 200; no cap is published
- No points: utilities, telecom, education, rent, wallet loads, government, insurance, fuel, cash, gift cards, tolls
- Zomato: Rs 120 off Rs 499 or more, 2 uses per month
- Blinkit: 10% off up to Rs 250, minimum Rs 750, once a month
- Paytm recharge, broadband, DTH: 5% off up to Rs 150, minimum Rs 299, once a month
- BookMyShow: 10% off up to Rs 100 a month, needs Rs 25,000 spend in the previous 3 months
- Cleartrip until 30 Nov 2027: flights 7% up to Rs 2,000; hotels 18% up to Rs 4,000, minimum Rs 4,000
- **Not confirmed:** start dates of the base rate, Blinkit and Paytm offers (30 Dec 2026 used);
  Cleartrip's terms say both "once a month" and once per offer period (once a month used).
- **Not modeled:** BookMyShow's spend waiver for new cards, its calendar-month spend window
  (a rolling 3 months is used), the RuPay UPI exclusion on Zomato and Paytm, activation
  benefit, dining programme.
