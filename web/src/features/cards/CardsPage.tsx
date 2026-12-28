import { useState } from 'react';
import { CardForm } from './CardForm';
import { formatPaiseAsRupees } from './money';
import { useArchiveCardMutation, useCreateCardMutation, useListCardsQuery, useUpdateCardMutation } from './cardsApi';
import type { Card, CreateCardInput } from './types';

type Panel = { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; card: Card };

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
  const { data: cards, isLoading, isFetching, isError, error, refetch } = useListCardsQuery({ includeArchived: showArchived });
  const [createCard, { isLoading: creating }] = useCreateCardMutation();
  const [updateCard, { isLoading: updating }] = useUpdateCardMutation();
  const [archiveCard, { isLoading: archiving }] = useArchiveCardMutation();

  const [panel, setPanel] = useState<Panel>({ mode: 'closed' });
  const [formError, setFormError] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  async function handleCreate(input: CreateCardInput) {
    setFormError(null);
    try {
      await createCard(input).unwrap();
      setPanel({ mode: 'closed' });
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function handleUpdate(id: string, input: CreateCardInput) {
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
    <section className="cards-page">
      <header className="cards-page-header">
        <h2>Your cards</h2>
        <div className="cards-page-actions">
          <label className="checkbox-label">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Show archived
          </label>
          {panel.mode === 'closed' && (
            <button type="button" onClick={() => { setFormError(null); setPanel({ mode: 'create' }); }}>
              + Add card
            </button>
          )}
        </div>
      </header>

      {panel.mode === 'create' && (
        <CardForm
          onSubmit={handleCreate}
          onCancel={() => setPanel({ mode: 'closed' })}
          submitting={creating}
          serverError={formError}
        />
      )}
      {panel.mode === 'edit' && (
        <CardForm
          initial={panel.card}
          onSubmit={(input) => handleUpdate(panel.card.id, input)}
          onCancel={() => setPanel({ mode: 'closed' })}
          submitting={updating}
          serverError={formError}
        />
      )}

      {archiveError && <p className="form-error" role="alert">{archiveError}</p>}

      {isLoading && <p className="status-message">Loading cards…</p>}

      {isError && !isLoading && (
        <div className="status-message status-error" role="alert">
          <p>Couldn't load your cards: {errorMessage(error)}</p>
          <button type="button" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      )}

      {!isLoading && !isError && cards && cards.length === 0 && (
        <p className="status-message">No cards yet. Add your first card to get started.</p>
      )}

      {!isLoading && !isError && cards && cards.length > 0 && (
        <ul className="card-list" aria-busy={isFetching}>
          {cards.map((card) => (
            <li key={card.id} className={`card-row${card.archivedAt ? ' card-row-archived' : ''}`}>
              <div className="card-row-main">
                <strong>{card.name}</strong>
                <span className="card-row-bank">{card.bank}</span>
                {card.archivedAt && <span className="badge">Archived</span>}
              </div>
              <div className="card-row-numbers">
                <span>Limit: {formatPaiseAsRupees(card.creditLimitPaise)}</span>
                <span>Outstanding: {formatPaiseAsRupees(card.outstandingPaise)}</span>
                <span>Available: {formatPaiseAsRupees(card.availableCreditPaise)}</span>
                <span className={card.isOverWarning ? 'utilisation-warning' : undefined}>
                  Utilisation: {card.utilisationPercent}%{card.isOverWarning ? ' ⚠' : ''}
                </span>
              </div>
              <div className="card-row-actions">
                {!card.archivedAt && (
                  <>
                    <button type="button" onClick={() => { setFormError(null); setPanel({ mode: 'edit', card }); }}>
                      Edit
                    </button>
                    <button type="button" onClick={() => handleArchive(card.id)} disabled={archiving}>
                      Archive
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
