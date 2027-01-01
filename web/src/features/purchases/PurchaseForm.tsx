import { skipToken } from "@reduxjs/toolkit/query";
import { useEffect, useMemo, useState } from "react";
import { CheckIcon, SparkleIcon } from "../../components/icons";
import {
  Badge,
  BankAvatar,
  Button,
  Checkbox,
  CheckboxLabel,
  Combobox,
  CreditCardFace,
  Field,
  Input,
  InlineError,
  SegmentedControl,
  StepHeading,
} from "../../components/ui";
import { useListCardsQuery } from "../cards/cardsApi";
import {
  formatPaiseAsRupees,
  paiseToRupeesString,
  rupeesStringToPaise,
} from "../cards/money";
import { today } from "../catalogue/values";
import { BlockedOffers, OtherShops } from "./OfferHints";
import {
  useCreateCategoryMutation,
  useCreateMerchantMutation,
  useListCategoriesQuery,
  useListMerchantsQuery,
  useRecommendPurchaseQuery,
} from "./purchasesApi";
import {
  byMostDays,
  longestInSplit,
  RepaymentDays,
  RepaymentDisclaimer,
} from "./Repayment";
import type {
  Channel,
  Purchase,
  RankedRecommendation,
  RecommendPurchaseInput,
  ShopOffer,
  UpsertPurchaseInput,
} from "./types";

interface PurchaseFormProps {
  /** Present when editing an existing purchase; absent when creating a new one. */
  initial?: Purchase;
  onSubmit: (input: UpsertPurchaseInput) => Promise<void>;
  onCancel: () => void;
  submitting: boolean;
  serverError?: string | null;
}

interface FieldErrors {
  category?: string;
  date?: string;
  totalAmount?: string;
  cards?: string;
  split?: string;
}

/** Strips anything but digits and a single decimal point, typed character by character. */
function sanitizeAmountInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const firstDot = cleaned.indexOf(".");
  if (firstDot === -1) return cleaned;
  return (
    cleaned.slice(0, firstDot + 1) +
    cleaned.slice(firstDot + 1).replace(/\./g, "")
  );
}

/** The value once it has stopped changing for a moment, so typing an amount doesn't send a request per key. */
function useSettled<T>(value: T, delayMs = 400): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

const FRESH = { refetchOnMountOrArgChange: true };

export function PurchaseForm({
  initial,
  onSubmit,
  onCancel,
  submitting,
  serverError,
}: PurchaseFormProps) {
  const { data: cards, isLoading: cardsLoading } = useListCardsQuery({
    includeArchived: false,
  });
  const { data: categories, isLoading: categoriesLoading } =
    useListCategoriesQuery();
  const { data: merchants, isLoading: merchantsLoading } =
    useListMerchantsQuery();
  const [createCategory] = useCreateCategoryMutation();
  const [createMerchant] = useCreateMerchantMutation();

  const [merchantId, setMerchantId] = useState(initial?.merchantId ?? "");
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [channel, setChannel] = useState<Channel>(initial?.channel ?? "ONLINE");
  const [editedDate, setDate] = useState(initial?.date ?? "");
  const date = initial ? editedDate : today(); // stays today if the form is left open overnight
  const [totalAmount, setTotalAmount] = useState(
    // The price before the offer; the purchase itself stores what was paid.
    initial
      ? paiseToRupeesString(
          initial.totalAmountPaise + (initial.offer?.discountPaise ?? 0),
        )
      : "",
  );
  const [note, setNote] = useState(initial?.note ?? "");
  const [showNote, setShowNote] = useState(!!initial?.note);
  const [selectedCardIds, setSelectedCardIds] = useState<string[]>(
    initial?.legs.map((l) => l.cardId) ?? [],
  );
  const [legAmounts, setLegAmounts] = useState<Record<string, string>>(
    Object.fromEntries(
      (initial?.legs ?? []).map((l) => [
        l.cardId,
        paiseToRupeesString(l.amountPaise),
      ]),
    ),
  );
  // Errors are derived fresh from the current field values on every render
  // (see computeErrors below) -- `attempted` only controls whether they're
  // shown yet, so a corrected field's message disappears the moment it's
  // fixed instead of lingering until the next full submit.
  const [attempted, setAttempted] = useState(false);

  const [offerTicked, setOfferTicked] = useState(!initial || !!initial.offer);

  const totalAmountPaise = rupeesStringToPaise(totalAmount);

  const excludePurchaseId = initial?.id;
  const details = useMemo<RecommendPurchaseInput | null>(
    () =>
      categoryId && totalAmountPaise && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? {
            merchantId: merchantId || undefined,
            categoryId,
            channel,
            date,
            amountPaise: totalAmountPaise,
            excludePurchaseId,
          }
        : null,
    [merchantId, categoryId, channel, date, totalAmountPaise, excludePurchaseId],
  );

  // Step 2: shown only while it still describes what is on the form.
  const [checkedDetails, setCheckedDetails] =
    useState<RecommendPurchaseInput | null>(null);
  const isChecked =
    !!checkedDetails && JSON.stringify(checkedDetails) === JSON.stringify(details);
  const {
    currentData: recommendation,
    isFetching: recommending,
    error: recommendError,
    refetch: checkAgain,
  } = useRecommendPurchaseQuery(isChecked ? checkedDetails : skipToken, FRESH);

  // Only changes the order of the list, never which card is Best Card.
  const [wantsMoreDays, setWantsMoreDays] = useState(false);
  const canSortByDays =
    !!recommendation &&
    recommendation.recommendations.filter(
      (r) => r.canAfford && recommendation.repayments[r.cardId],
    ).length > 1;
  const sortedByDays = wantsMoreDays && canSortByDays;
  const suggestedLongest = longestInSplit(
    recommendation?.splitSuggestion?.map((a) => a.cardId) ?? [],
    recommendation?.repayments ?? {},
  );

  // Step 3: the offer a single chosen card has at this shop, found even if the
  // user never pressed "Check now", so its use is always recorded.
  const onlyCardId = selectedCardIds.length === 1 ? selectedCardIds[0] : null;
  const settledDetails = useSettled(details);
  const needsOfferCheck = !!onlyCardId && !!merchantId && !!details;
  // The same answer holds each card's repayment days, for the legs of a split.
  const needsSplitDays = selectedCardIds.length > 1 && !!details;
  const offerCheck = useRecommendPurchaseQuery(
    (needsOfferCheck || needsSplitDays) && settledDetails === details ? details : skipToken,
    FRESH,
  );
  const checkingOffer =
    needsOfferCheck && (settledDetails !== details || offerCheck.isFetching);
  const cardOffer =
    needsOfferCheck && !checkingOffer
      ? offerCheck.currentData?.recommendations.find(
          (r) => r.cardId === onlyCardId && r.offer && r.payablePaise > 0,
        )
      : undefined;
  const appliedOffer = offerTicked ? cardOffer : undefined;
  const payablePaise = appliedOffer?.payablePaise ?? totalAmountPaise;
  const splitRepayments = needsSplitDays
    ? (offerCheck.currentData?.repayments ?? {})
    : {};
  const splitLongest = longestInSplit(selectedCardIds, splitRepayments);
  const offerLost = !!initial?.offer && !checkingOffer && !cardOffer;

  const legSumPaise = selectedCardIds.reduce(
    (sum, id) => sum + (rupeesStringToPaise(legAmounts[id] ?? "") ?? 0),
    0,
  );

  function computeErrors(): FieldErrors {
    const next: FieldErrors = {};
    if (!categoryId) next.category = "Pick a category.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = "Pick a date.";
    if (totalAmountPaise === null || totalAmountPaise <= 0)
      next.totalAmount = "Enter an amount greater than 0.";
    if (selectedCardIds.length === 0) next.cards = "Select at least one card.";
    if (
      totalAmountPaise !== null &&
      selectedCardIds.length > 1 &&
      legSumPaise !== totalAmountPaise
    ) {
      next.split = `Split amounts (${formatPaiseAsRupees(legSumPaise)}) must add up to the total (${formatPaiseAsRupees(totalAmountPaise)}).`;
    }
    return next;
  }

  const errors = attempted ? computeErrors() : {};

  function toggleCard(cardId: string) {
    setSelectedCardIds((prev) => {
      if (prev.includes(cardId)) {
        const next = prev.filter((id) => id !== cardId);
        return next;
      }
      const next = [...prev, cardId];
      // Convenience: a single selected card always gets the full amount.
      if (next.length === 1 && totalAmountPaise !== null) {
        setLegAmounts((la) => ({
          ...la,
          [cardId]: paiseToRupeesString(totalAmountPaise),
        }));
      }
      return next;
    });
  }

  function setLegAmount(cardId: string, value: string) {
    setLegAmounts((prev) => ({ ...prev, [cardId]: value }));
  }

  function applySplitSuggestion(
    allocations: { cardId: string; amountPaise: number }[],
  ) {
    setSelectedCardIds(allocations.map((a) => a.cardId));
    setLegAmounts(
      Object.fromEntries(
        allocations.map((a) => [a.cardId, paiseToRupeesString(a.amountPaise)]),
      ),
    );
  }

  function useSingleCard(cardId: string) {
    if (totalAmountPaise === null) return;
    setSelectedCardIds([cardId]);
    setLegAmounts({ [cardId]: paiseToRupeesString(totalAmountPaise) });
  }

  function handleGetRecommendations() {
    setAttempted(true);
    if (isChecked) void checkAgain();
    else setCheckedDetails(details);
  }

  function buyAtOtherShop(shop: ShopOffer) {
    setMerchantId(shop.merchantId);
    useSingleCard(shop.cardId);
    setOfferTicked(true);
    if (details) setCheckedDetails({ ...details, merchantId: shop.merchantId });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    const currentErrors = computeErrors();
    if (Object.keys(currentErrors).length > 0 || checkingOffer) return;

    await onSubmit({
      merchantId: merchantId || undefined,
      categoryId,
      channel,
      date,
      totalAmountPaise: payablePaise!,
      note: note.trim() || undefined,
      legs: selectedCardIds.map((cardId) => ({
        cardId,
        amountPaise: onlyCardId
          ? payablePaise!
          : (rupeesStringToPaise(legAmounts[cardId] ?? "") ?? 0),
      })),
      ...(appliedOffer?.offer && {
        offerId: appliedOffer.offer.id,
        orderValuePaise: totalAmountPaise!,
      }),
    });
  }

  const activeCards = useMemo(
    () => (cards ?? []).filter((c) => !c.archivedAt),
    [cards],
  );

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <div className="flex flex-col gap-4 rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/70 to-white p-4 sm:p-5">
        <StepHeading step={1} title="What are you buying?" />

        <div className="flex flex-row items-start justify-between gap-2 sm:gap-4">
          <div className="min-w-0 flex-1">
            <label
              htmlFor="totalAmount"
              className="text-xs font-medium uppercase tracking-wide text-slate-500"
            >
              Amount
            </label>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-3xl font-bold text-slate-300">₹</span>
              <input
                id="totalAmount"
                type="text"
                inputMode="decimal"
                value={totalAmount}
                onChange={(e) =>
                  setTotalAmount(sanitizeAmountInput(e.target.value))
                }
                placeholder="0"
                className="w-full min-w-0 border-none bg-transparent font-mono !text-4xl font-bold tabular-nums tracking-tight text-slate-900 outline-none placeholder:text-slate-300"
              />
            </div>
            {errors.totalAmount && (
              <p className="mt-1 text-xs font-medium text-red-600">
                {errors.totalAmount}
              </p>
            )}
          </div>

          <div className="shrink-0">
            <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
              Channel
            </span>
            <SegmentedControl
              options={[
                { value: "ONLINE", label: "Online" },
                { value: "OFFLINE", label: "Offline" },
              ]}
              value={channel}
              onChange={setChannel}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Merchant (optional)"
            htmlFor="merchant"
            hint="Search, or type a new one to add it"
          >
            <Combobox
              id="merchant"
              items={(merchants ?? []).map((m) => ({
                id: m.id,
                label: m.name,
              }))}
              value={merchantId}
              onSelect={(id) => {
                setMerchantId(id);
                const merchant = merchants?.find((m) => m.id === id);
                if (merchant) setCategoryId(merchant.defaultCategoryId);
              }}
              placeholder="e.g. Swiggy, Amazon…"
              loading={merchantsLoading}
              createKind="merchant"
              onCreate={
                categoryId
                  ? async (name) => {
                      const merchant = await createMerchant({
                        name,
                        defaultCategoryId: categoryId,
                      }).unwrap();
                      return merchant.id;
                    }
                  : undefined
              }
            />
            {!categoryId && (
              <p className="text-xs text-slate-400">
                Pick a category first to add a new merchant.
              </p>
            )}
          </Field>
          <Field
            label="Category"
            htmlFor="category"
            error={errors.category}
            hint="Search, or type a new one to add it"
          >
            <Combobox
              id="category"
              items={(categories ?? []).map((c) => ({
                id: c.id,
                label: c.name,
              }))}
              value={categoryId}
              onSelect={(id) => setCategoryId(id)}
              placeholder="e.g. Dining, Travel…"
              loading={categoriesLoading}
              createKind="category"
              onCreate={async (name) => {
                const category = await createCategory({ name }).unwrap();
                return category.id;
              }}
            />
          </Field>
        </div>

        {/* Editing an existing purchase may need its date corrected; a new
            one is always "today" -- the field only clutters that case, so
            `date` is always today() without being shown. */}
        {initial && (
          <Field label="Date" htmlFor="date" error={errors.date}>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
        )}

        {showNote ? (
          <Field label="Note" htmlFor="note">
            <Input
              id="note"
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything worth remembering about this one?"
            />
          </Field>
        ) : (
          <button
            type="button"
            onClick={() => setShowNote(true)}
            className="self-start text-xs font-medium text-emerald-700 hover:text-emerald-800 hover:underline"
          >
            + Add a note
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-100 bg-white p-4 sm:p-5">
        <StepHeading
          step={2}
          title="Check the best card to use"
          subtitle="See what each card would earn before you pay"
        />
        <p className="-mt-1 text-xs text-slate-400">
          Just checking? You can stop here. Saving below is only for purchases
          you want tracked for caps and rewards.
        </p>

        <Button
          type="button"
          variant="primary"
          onClick={handleGetRecommendations}
          disabled={recommending}
          className="self-start shadow-sm"
        >
          <SparkleIcon className="h-4 w-4" />
          {recommending ? "Checking…" : "Check now"}
        </Button>

        {recommendError && (
          <InlineError
            message={`Couldn't get recommendations: ${errorMessage(recommendError)}`}
          />
        )}

        {canSortByDays && (
          <CheckboxLabel className="self-start">
            <Checkbox
              checked={wantsMoreDays}
              onChange={(e) => setWantsMoreDays(e.target.checked)}
            />
            <span>I need more days to repay</span>
          </CheckboxLabel>
        )}

        {recommendation && (
          <ul className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {(sortedByDays
              ? byMostDays(
                  recommendation.recommendations,
                  recommendation.repayments,
                )
              : recommendation.recommendations
            ).map(
              (rec: RankedRecommendation) => {
                // Two separate facts: a card can be both, either or neither.
                const isBest = recommendation.bestCardIds.includes(rec.cardId);
                const isLongest =
                  recommendation.longestRepaymentCardIds.includes(rec.cardId);
                return (
                  <li
                    key={rec.cardId}
                    className={
                      isBest
                        ? `rounded-xl border-2 border-emerald-500 bg-emerald-50/60 p-4 shadow-sm ${recommendation.bestCardIds.length === 1 && !sortedByDays ? "lg:col-span-2" : ""}`
                        : rec.canAfford
                          ? "rounded-xl border border-slate-200 bg-white p-4"
                          : "rounded-xl border border-slate-200 bg-slate-50 p-4 opacity-60"
                    }
                  >
                    {(isBest || isLongest) && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {isBest && <Badge tone="success">Best Card</Badge>}
                        {isLongest && (
                          <Badge tone="info">Longest Repayment</Badge>
                        )}
                      </div>
                    )}
                    <div className="flex items-start gap-3">
                      <BankAvatar name={rec.bank} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-1">
                          <strong className="text-sm font-semibold text-slate-900">
                            {rec.cardName}
                          </strong>
                          <span className="text-xs text-slate-500">
                            {rec.bank}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600">
                          {rec.reason}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          {rec.pointsEarned > 0 && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                              {rec.pointsEarned} pts
                            </span>
                          )}
                          {rec.cashbackPaise > 0 && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                              {formatPaiseAsRupees(rec.cashbackPaise)} cashback
                            </span>
                          )}
                          {rec.discountPaise > 0 && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                              {formatPaiseAsRupees(rec.discountPaise)} off, pay{" "}
                              {formatPaiseAsRupees(rec.payablePaise)}
                            </span>
                          )}
                          <span
                            className={
                              isBest
                                ? "text-sm font-bold text-emerald-700"
                                : "text-sm font-semibold text-slate-800"
                            }
                          >
                            Est. value:{" "}
                            {formatPaiseAsRupees(rec.estimatedValuePaise)}
                          </span>
                        </div>
                        {rec.canAfford && (
                          <div className="mt-2">
                            <RepaymentDays
                              repayment={recommendation.repayments[rec.cardId]}
                            />
                          </div>
                        )}
                        {rec.canAfford && (
                          <Button
                            type="button"
                            size="sm"
                            variant={isBest ? "primary" : "secondary"}
                            className="mt-3"
                            onClick={() => useSingleCard(rec.cardId)}
                          >
                            Use this card
                          </Button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              },
            )}
            {recommendation.splitSuggestion && (
              <li className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 lg:col-span-2">
                <p className="text-xs text-slate-600">
                  No single card covers this. Suggested split:
                </p>
                <ul className="mt-1.5 flex flex-col gap-1.5">
                  {recommendation.splitSuggestion.map((a) => (
                    <li key={a.cardId}>
                      <p className="text-xs font-medium text-slate-800">
                        {activeCards.find((c) => c.id === a.cardId)?.name ??
                          a.cardId}{" "}
                        ({formatPaiseAsRupees(a.amountPaise)})
                      </p>
                      {suggestedLongest.includes(a.cardId) && (
                        <Badge tone="info">Longest Repayment</Badge>
                      )}
                      <RepaymentDays
                        repayment={recommendation.repayments[a.cardId]}
                      />
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  className="mt-2"
                  onClick={() =>
                    applySplitSuggestion(recommendation.splitSuggestion!)
                  }
                >
                  Apply this split
                </Button>
              </li>
            )}
          </ul>
        )}

        {recommendation &&
          Object.keys(recommendation.repayments).length > 0 && (
            <RepaymentDisclaimer />
          )}

        {recommendation && (
          <>
            <OtherShops
              shops={recommendation.otherShops}
              onUse={buyAtOtherShop}
            />
            <BlockedOffers offers={recommendation.blockedOffers} />
          </>
        )}
      </div>

      <fieldset className="flex flex-col gap-3 rounded-2xl border border-slate-100 bg-white p-4 sm:p-5">
        <legend className="w-full">
          <StepHeading step={3} title="Pay with" />
        </legend>
        {cardsLoading && (
          <p className="text-sm text-slate-500">Loading cards…</p>
        )}
        {!cardsLoading && activeCards.length === 0 && (
          <p className="text-sm text-slate-500">Add a card first.</p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {activeCards.map((card) => {
            const selected = selectedCardIds.includes(card.id);
            return (
              <div
                key={card.id}
                role="button"
                tabIndex={0}
                onClick={() => toggleCard(card.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleCard(card.id);
                  }
                }}
                className={
                  selected
                    ? "relative cursor-pointer rounded-2xl ring-2 ring-emerald-500 ring-offset-2 transition-transform"
                    : "relative cursor-pointer rounded-2xl transition-transform hover:-translate-y-0.5"
                }
              >
                <CreditCardFace
                  bank={card.bank}
                  name={card.name}
                  muted={!selected && selectedCardIds.length > 0}
                />
                {selected && (
                  <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white shadow">
                    <CheckIcon className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {onlyCardId && payablePaise !== null && payablePaise > 0 && (
          <div
            className="flex flex-col gap-2 rounded-lg bg-slate-50 p-3"
            aria-live="polite"
          >
            {cardOffer?.offer && (
              <CheckboxLabel className="items-start">
                <Checkbox
                  className="mt-0.5"
                  checked={offerTicked}
                  onChange={(e) => setOfferTicked(e.target.checked)}
                />
                <span>
                  I'm using this offer:{" "}
                  <strong className="font-semibold">
                    {formatPaiseAsRupees(cardOffer.discountPaise)} off
                  </strong>
                  <span className="block text-xs text-slate-500">
                    {cardOffer.offer.title}
                  </span>
                </span>
              </CheckboxLabel>
            )}
            {offerLost && (
              <p className="text-xs font-medium text-amber-700">
                The {formatPaiseAsRupees(initial!.offer!.discountPaise)} off
                saved with this purchase doesn't apply to these details, so
                saving will remove it.
              </p>
            )}
            {offerCheck.isError && needsOfferCheck && (
              <p className="text-xs font-medium text-red-600">
                Couldn't check this card's offers. Saving won't record one.
              </p>
            )}
            <div className="flex items-baseline justify-between gap-3 text-sm text-slate-700">
              <span>
                {checkingOffer ? "Checking offers…" : "Charged to this card"}
              </span>
              <strong className="text-base font-semibold text-slate-900">
                {formatPaiseAsRupees(payablePaise)}
              </strong>
            </div>
          </div>
        )}

        {selectedCardIds.length > 1 && (
          <div className="flex flex-col gap-2 rounded-lg bg-slate-50 p-3">
            {selectedCardIds.map((cardId) => {
              const card = activeCards.find((c) => c.id === cardId);
              if (!card) return null;
              return (
                <div
                  key={cardId}
                  className="flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <span className="text-sm text-slate-700">{card.name}</span>
                    {splitLongest.includes(cardId) && (
                      <div>
                        <Badge tone="info">Longest Repayment</Badge>
                      </div>
                    )}
                    <RepaymentDays repayment={splitRepayments[cardId]} />
                  </div>
                  <div className="w-28 shrink-0 sm:w-32">
                    <Input
                      inputMode="decimal"
                      aria-label={`Amount on ${card.name}`}
                      value={legAmounts[cardId] ?? ""}
                      onChange={(e) => setLegAmount(cardId, e.target.value)}
                    />
                  </div>
                </div>
              );
            })}
            {Object.keys(splitRepayments).length > 0 && <RepaymentDisclaimer />}
          </div>
        )}

        {errors.cards && (
          <p className="text-xs font-medium text-red-600">{errors.cards}</p>
        )}
        {errors.split && (
          <p className="text-xs font-medium text-red-600">{errors.split}</p>
        )}
      </fieldset>

      {serverError && <InlineError message={serverError} />}

      <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row">
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={submitting || checkingOffer}
          className="flex-1 py-3 text-base shadow-sm sm:flex-none"
        >
          {submitting
            ? "Saving…"
            : initial
              ? "Save changes"
              : "I've paid, save this purchase"}
        </Button>
        <Button type="button" onClick={onCancel} disabled={submitting}>
          {initial ? "Cancel" : "Clear"}
        </Button>
      </div>
    </form>
  );
}

function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === "object" && "message" in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === "string") return message;
      if (Array.isArray(message)) return message.join(", ");
    }
  }
  return "Something went wrong. Please try again.";
}
