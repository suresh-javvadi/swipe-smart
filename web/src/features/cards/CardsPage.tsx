import { useMemo, useState } from 'react';
import { ArchiveIcon, PencilIcon, PlusIcon } from '../../components/icons';
import { Badge, Button, Card, CheckboxLabel, Checkbox, CreditCardFace, EmptyState, ErrorState, ListSkeleton, Modal, PageHeader } from '../../components/ui';
import { CardForm } from './CardForm';
import { CardUsagePanel } from './CardUsagePanel';
import { formatPaiseAsRupees } from './money';
import { useArchiveCardMutation, useCreateCardMutation, useListCardsQuery, useUpdateCardMutation } from './cardsApi';
import type { Card as CardModel, CreateCardInput, UpdateCardInput } from './types';

type Panel = { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; card: CardModel };

function formatRelativeDay(date: string, daysUntil: number, verb: 'generates' | 'due'): string {
  if (daysUntil === 0) return `${verb === 'due' ? 'Due' : 'Bill generates'} today (${date})`;
  if (daysUntil === 1) return `${verb === 'due' ? 'Due' : 'Bill generates'} tomorrow (${date})`;
  return `${verb === 'due' ? 'Due' : 'Bill generates'} in ${daysUntil} days (${date})`;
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
  const [archiveCard, { isLoading: archiving }] = useArchiveCardMutation();
  const [panel, setPanel] = useState<Panel>({ mode: 'closed' });
  const [formError, setFormError] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [expandedUsageCardId, setExpandedUsageCardId] = useState<string | null>(null);

  async function handleCreate(input: CreateCardInput) {
    setFormError(null);
    try {
      await createCard(input).unwrap();
      setPanel({ mode: 'closed' });
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function handleUpdate(id: string, input: UpdateCardInput) {
    setFormError(null);
    try {
      await updateCard({ id, body: input }).unwrap();
      setPanel({ mode: 'closed' });
    } catch (err) {
      setFormError(errorMessage(err));
    }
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
          onSubmit={(input) => handleCreate(input as CreateCardInput)}
          onCancel={() => setPanel({ mode: 'closed' })}
          submitting={creating}
          serverError={formError}
        />
      </Modal>
      <Modal open={panel.mode === 'edit'} onClose={() => setPanel({ mode: 'closed' })} title="Edit card">
        {panel.mode === 'edit' && (
          <CardForm
            initial={panel.card}
            onSubmit={(input) => handleUpdate(panel.card.id, input)}
            onCancel={() => setPanel({ mode: 'closed' })}
            submitting={updating}
            serverError={formError}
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
                <Card className={card.archivedAt ? 'h-full overflow-hidden opacity-60' : 'h-full overflow-hidden'}>
                  <CreditCardFace
                    bank={card.bank}
                    name={card.name}
                    muted={!!card.archivedAt}
                    square
                    availableLabel="Available credit"
                    availableValue={formatPaiseAsRupees(card.availableCreditPaise)}
                    stats={[
                      { label: 'Credit limit', value: formatPaiseAsRupees(card.creditLimitPaise) },
                      { label: 'Outstanding', value: formatPaiseAsRupees(card.outstandingPaise) },
                      { label: 'Utilisation', value: `${card.utilisationPercent}%`, warn: card.isOverWarning },
                    ]}
                  />

                  <div className="flex flex-col gap-3 p-3.5 sm:p-4">
                    {/* The card face above already shows bank + name, which
                        is nearly always the same thing as the linked
                        CardProduct's name -- showing that name again here
                        read as a plain duplicate, so only "Archived" (real,
                        distinct information) gets a badge in the list view.
                        The linked product is still visible/editable in the
                        Edit form itself. */}
                    {card.archivedAt && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge>Archived</Badge>
                      </div>
                    )}

                    <div className="flex flex-col gap-1 rounded-lg bg-slate-50 px-2.5 py-2 text-sm">
                      <span className="text-slate-600">{formatRelativeDay(card.nextBillDate, card.daysUntilBill, 'generates')}</span>
                      <span className={card.daysUntilDue <= 3 ? 'font-medium text-amber-600' : 'text-slate-600'}>
                        {formatRelativeDay(card.nextDueDate, card.daysUntilDue, 'due')}
                        {card.daysUntilDue <= 3 ? ' ⚠' : ''}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => setExpandedUsageCardId(usageExpanded ? null : card.id)}>
                        {usageExpanded ? 'Hide usage' : 'Usage'}
                      </Button>
                      {!card.archivedAt && (
                        <>
                          <Button
                            size="sm"
                            onClick={() => {
                              setFormError(null);
                              setPanel({ mode: 'edit', card });
                            }}
                          >
                            <PencilIcon className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => handleArchive(card.id)} disabled={archiving}>
                            <ArchiveIcon className="h-3.5 w-3.5" />
                            Archive
                          </Button>
                        </>
                      )}
                    </div>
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
