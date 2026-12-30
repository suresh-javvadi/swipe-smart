import { useState } from 'react';
import type { ReactNode } from 'react';
import { errorMessage } from '../../app/errors';
import { Button, InlineError } from '../../components/ui';

/**
 * A form saved in two steps: fill it in, then read what it means in plain
 * words and confirm. `build` returns the input to save, or a message about
 * what is still wrong.
 */
export function ReviewForm<T extends object>({
  build,
  summarize,
  save,
  onDone,
  children,
}: {
  build: () => T | string;
  summarize: (input: T) => string[];
  save: (input: T) => Promise<unknown>;
  onDone: () => void;
  children: ReactNode;
}) {
  const [review, setReview] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function confirm(input: T) {
    setSaving(true);
    setError(null);
    try {
      await save(input);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  }

  if (review) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm font-medium text-slate-700">Check before saving</p>
        <ul className="flex flex-col gap-1.5 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-slate-800">
          {summarize(review).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {error && <InlineError message={error} />}
        <div className="flex gap-2">
          <Button variant="primary" disabled={saving} onClick={() => void confirm(review)}>
            {saving ? 'Saving…' : 'Confirm and save'}
          </Button>
          <Button
            disabled={saving}
            onClick={() => {
              setError(null);
              setReview(null);
            }}
          >
            Back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      // Any edit makes the last message stale. Clicks cover the pickers and toggles.
      onChange={() => setError(null)}
      onClick={() => setError(null)}
      onSubmit={(e) => {
        e.preventDefault();
        const result = build();
        if (typeof result === 'string') {
          setError(result);
        } else {
          setError(null);
          setReview(result);
        }
      }}
    >
      {children}
      {error && <InlineError message={error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary">
          Review
        </Button>
        <Button type="button" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
