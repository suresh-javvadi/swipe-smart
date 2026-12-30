import { useMemo, useState, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { ArchiveIcon, LinkIcon, PaymentIcon, PencilIcon, PlusIcon, UsageIcon } from '../../components/icons';
import { Badge, Button, Card, CheckboxLabel, Checkbox, CreditCardFace, EmptyState, ErrorState, ListSkeleton, Modal, PageHeader } from '../../components/ui';
import { NetworkMark } from '../../components/cardNetwork';
import { CardForm } from './CardForm';
import { CardUsagePanel } from './CardUsagePanel';
import { SharedLimitPanel } from './SharedLimitPanel';
import { OpeningBalancePanel } from './OpeningBalancePanel';
import { errorCode } from '../../app/errors';
import { formatPaiseAsRupees } from './money';
import {
  useAdjustOpeningBalanceMutation,
  useArchiveCardMutation,
  useChangeSharedLimitMutation,
  useCreateCardMutation,
  useLinkSharedLimitMutation,
  useListCardsQuery,
  useUnlinkSharedLimitMutation,
  useUpdateCardMutation,
} from './cardsApi';
import type { Card as CardModel, CreateCardInput, UpdateCardInput } from './types';

type Panel = { mode: 'closed' } | { mode: 'create' } | { mode: 'edit' | 'sharedLimit' | 'openingBalance'; card: CardModel };

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-slate-900">{children}</dd>
    </div>
  );
}

function BillDate({ date, daysUntil, urgent = false }: { date: string; daysUntil: number; urgent?: boolean }) {
  const day = new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const relative = daysUntil === 0 ? 'today' : daysUntil === 1 ? 'tomorrow' : `in ${daysUntil} days`;
  return (
    <>
      {day} <span className={urgent ? 'font-semibold text-amber-700' : 'font-normal text-slate-500'}>{relative}</span>
    </>
  );
}

interface CardActionProps {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  /** The full name, when the visible label is shortened to fit. */
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  expanded?: boolean;
}

function CardAction({ icon: Icon, label, title, onClick, disabled, expanded }: CardActionProps) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      aria-expanded={expanded}
      className={`flex min-w-0 flex-1 flex-col items-center gap-1 py-2.5 text-xs font-medium transition-colors hover:bg-slate-50 hover:text-emerald-700 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-600 disabled:opacity-50 ${
        expanded ? 'text-emerald-700' : 'text-slate-600'
      }`}
    >
      <Icon className="h-4.5 w-4.5" aria-hidden />
      {label}
    </button>
  );
}

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'data' in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === 'object' && 'message' in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === 'string') return message;
      if (Array.isArray(message)) return message.join(', ');
    }
  }
  return 'Something went wrong. Please try again.';
}

export function CardsPage() {
  const [showArchived, setShowArchived] = useState(false);
  const { data: cardsData, isLoading, isFetching, isError, error, refetch } = useListCardsQuery({ includeArchived: showArchived });
  const cards = useMemo(() => {
    if (!cardsData) return cardsData;
    const bankOrder: string[] = [];
    for (const card of cardsData) {
      if (!bankOrder.includes(card.bank)) bankOrder.push(card.bank);
    }
    return [...cardsData].sort((a, b) => bankOrder.indexOf(a.bank) - bankOrder.indexOf(b.bank));
  }, [cardsData]);
  const [createCard, { isLoading: creating }] = useCreateCardMutation();
  const [updateCard, { isLoading: updating }] = useUpdateCardMutation();
  const [linkSharedLimit, { isLoading: linking }] = useLinkSharedLimitMutation();
  const [changeSharedLimit, { isLoading: changingLimit }] = useChangeSharedLimitMutation();
  const [unlinkSharedLimit, { isLoading: unlinking }] = useUnlinkSharedLimitMutation();
  const [adjustOpeningBalance, { isLoading: adjusting }] = useAdjustOpeningBalanceMutation();
  const [archiveCard, { isLoading: archiving }] = useArchiveCardMutation();
  const [panel, setPanel] = useState<Panel>({ mode: 'closed' });
  const [formError, setFormError] = useState<string | null>(null);
  const [formErrorCode, setFormErrorCode] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [expandedUsageCardId, setExpandedUsageCardId] = useState<string | null>(null);

  async function submitPanel(request: { unwrap: () => Promise<CardModel> }) {
    setFormError(null);
    try {
      await request.unwrap();
      setPanel({ mode: 'closed' });
    } catch (err) {
      setFormErrorCode(errorCode(err));
      setFormError(errorMessage(err));
    }
  }

  function openPanel(mode: 'edit' | 'sharedLimit' | 'openingBalance', card: CardModel) {
    setFormError(null);
    setPanel({ mode, card });
  }

  function sharedLimitPartners(card: CardModel): CardModel[] {
    const alreadyShared = new Set(card.sharedLimit?.otherCards.map((c) => c.id));
    return (cards ?? []).filter((c) => c.id !== card.id && !c.archivedAt && !alreadyShared.has(c.id) && c.bankKey === card.bankKey);
  }

  async function handleArchive(id: string) {
    setArchiveError(null);
    try {
      await archiveCard(id).unwrap();
    } catch (err) {
      setArchiveError(errorMessage(err));
    }
  }

  return (
    <section className="flex flex-col gap-5">
      <PageHeader
        title="Your cards"
        action={
          panel.mode === 'closed' && (
            <Button
              variant="primary"
              onClick={() => {
                setFormError(null);
                setPanel({ mode: 'create' });
              }}
            >
              <PlusIcon className="h-4 w-4" />
              Add card
            </Button>
          )
        }
      />

      <CheckboxLabel>
        <Checkbox checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
        Show archived cards
      </CheckboxLabel>

      <Modal open={panel.mode === 'create'} onClose={() => setPanel({ mode: 'closed' })} title="Add card">
        <CardForm
          onSubmit={(input) => submitPanel(createCard(input as CreateCardInput))}
          onCancel={() => setPanel({ mode: 'closed' })}
          submitting={creating}
          serverError={formError}
        />
      </Modal>
      <Modal open={panel.mode === 'edit'} onClose={() => setPanel({ mode: 'closed' })} title="Edit card">
        {panel.mode === 'edit' && (
          <CardForm
            initial={panel.card}
            onSubmit={(input) => submitPanel(updateCard({ id: panel.card.id, body: input as UpdateCardInput }))}
            onCancel={() => setPanel({ mode: 'closed' })}
            submitting={updating}
            serverError={formError}
          />
        )}
      </Modal>

      <Modal open={panel.mode === 'sharedLimit'} onClose={() => setPanel({ mode: 'closed' })} title="Shared limit">
        {panel.mode === 'sharedLimit' && (
          <SharedLimitPanel
            card={panel.card}
            partners={sharedLimitPartners(panel.card)}
            onLink={(withCardId) => submitPanel(linkSharedLimit({ id: panel.card.id, withCardId }))}
            onChangeLimit={(limitPaise) => submitPanel(changeSharedLimit({ id: panel.card.id, limitPaise }))}
            onUnlink={(body) => submitPanel(unlinkSharedLimit({ id: panel.card.id, body }))}
            submitting={linking || changingLimit || unlinking}
            serverError={formError}
          />
        )}
      </Modal>

      <Modal open={panel.mode === 'openingBalance'} onClose={() => setPanel({ mode: 'closed' })} title="Correct balance">
        {panel.mode === 'openingBalance' && (
          <OpeningBalancePanel
            card={panel.card}
            onSubmit={(body) => submitPanel(adjustOpeningBalance({ id: panel.card.id, body }))}
            submitting={adjusting}
            serverError={formError}
            overLimit={formError !== null && formErrorCode === 'OVER_LIMIT'}
          />
        )}
      </Modal>

      {archiveError && <ErrorState message={archiveError} />}

      {isLoading && <ListSkeleton rows={2} />}

      {isError && !isLoading && <ErrorState message={`Couldn't load your cards: ${errorMessage(error)}`} onRetry={refetch} />}

      {!isLoading && !isError && cards && cards.length === 0 && (
        <EmptyState title="No cards yet" description="Add your first card to start tracking spend, caps and offers." />
      )}

      {!isLoading && !isError && cards && cards.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-busy={isFetching}>
          {cards.map((card) => {
            const usageExpanded = expandedUsageCardId === card.id;
            return (
              <li key={card.id}>
                <Card className={card.archivedAt ? 'flex h-full flex-col overflow-hidden opacity-60' : 'flex h-full flex-col overflow-hidden'}>
                  <CreditCardFace
                    bank={card.bank}
                    name={card.name}
                    muted={!!card.archivedAt}
                    square
                    networkMark={card.network && <NetworkMark network={card.network} />}
                    availableLabel="Available credit"
                    availableValue={formatPaiseAsRupees(card.availableCreditPaise)}
                    stats={[
                      { label: card.sharedLimit ? 'Shared limit' : 'Credit limit', value: formatPaiseAsRupees(card.creditLimitPaise) },
                      { label: 'Outstanding', value: formatPaiseAsRupees(card.outstandingPaise) },
                      { label: 'Utilisation', value: `${card.utilisationPercent}%`, warn: card.isOverWarning },
                    ]}
                  />

                  <div className="px-4 py-2">
                    {/* The card face above already shows bank + name, which
                        is nearly always the same thing as the linked
                        CardProduct's name -- showing that name again here
                        read as a plain duplicate, so only "Archived" (real,
                        distinct information) gets a badge in the list view.
                        The linked product is still visible/editable in the
                        Edit form itself. */}
                    {card.archivedAt && (
                      <div className="py-2">
                        <Badge>Archived</Badge>
                      </div>
                    )}

                    <dl className="divide-y divide-slate-100 text-sm">
                      <DetailRow label="Next bill">
                        <BillDate date={card.nextBillDate} daysUntil={card.daysUntilBill} />
                      </DetailRow>
                      <DetailRow label="Payment due">
                        <BillDate date={card.nextDueDate} daysUntil={card.daysUntilDue} urgent={card.daysUntilDue <= 3} />
                      </DetailRow>
                      {card.sharedLimit && card.sharedLimit.otherCards.length > 0 && (
                        <>
                          <DetailRow label="Shared with">{card.sharedLimit.otherCards.map((c) => c.name).join(', ')}</DetailRow>
                          <DetailRow label="Total outstanding">{formatPaiseAsRupees(card.sharedLimit.totalOutstandingPaise)}</DetailRow>
                        </>
                      )}
                    </dl>
                  </div>

                  <div className="mt-auto flex border-t border-slate-200">
                    <CardAction
                      icon={UsageIcon}
                      label="Usage"
                      expanded={usageExpanded}
                      onClick={() => setExpandedUsageCardId(usageExpanded ? null : card.id)}
                    />
                    {card.openingBalanceLocked && (
                      <CardAction icon={PaymentIcon} label="Balance" title="Correct balance" onClick={() => openPanel('openingBalance', card)} />
                    )}
                    {!card.archivedAt && (
                      <>
                        <CardAction icon={PencilIcon} label="Edit" onClick={() => openPanel('edit', card)} />
                        {(card.sharedLimit || sharedLimitPartners(card).length > 0) && (
                          <CardAction icon={LinkIcon} label="Limit" title="Shared limit" onClick={() => openPanel('sharedLimit', card)} />
                        )}
                        <CardAction icon={ArchiveIcon} label="Archive" onClick={() => handleArchive(card.id)} disabled={archiving} />
                      </>
                    )}
                  </div>
                  {usageExpanded && (
                    <div className="border-t border-slate-200 bg-slate-50/60 p-4 sm:p-5">
                      <CardUsagePanel cardId={card.id} />
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
