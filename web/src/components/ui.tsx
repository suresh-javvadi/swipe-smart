import { useEffect, useMemo, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, LabelHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
type ButtonSize = 'sm' | 'md';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-emerald-600 text-white hover:bg-emerald-700 active:bg-emerald-800 disabled:bg-emerald-300',
  secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 active:bg-slate-100 disabled:text-slate-400',
  danger: 'bg-white text-red-600 border border-red-200 hover:bg-red-50 active:bg-red-100 disabled:text-red-300',
  ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 active:bg-slate-200 disabled:text-slate-300',
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2.5 text-sm',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors',
        'disabled:cursor-not-allowed',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      {...props}
    />
  );
}

export function Field({
  label,
  htmlFor,
  error,
  children,
  hint,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-sm font-medium text-slate-700">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
      {error && (
        <p className="text-xs font-medium text-red-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const fieldBase =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 placeholder:text-slate-400 ' +
  'focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 disabled:bg-slate-100 disabled:text-slate-400';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(fieldBase, className)} {...props} />;
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(fieldBase, className)} {...props} />;
}

export function Checkbox({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="checkbox"
      className={cx(
        'h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-2 focus:ring-emerald-500 focus:ring-offset-0',
        className,
      )}
      {...props}
    />
  );
}

export function CheckboxLabel({ className, children, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label className={cx('inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer select-none', className)} {...props}>
      {children}
    </label>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-xl border border-slate-200 bg-white shadow-sm', className)}>{children}</div>;
}

type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-600',
  info: 'bg-sky-100 text-sky-700',
  success: 'bg-emerald-100 text-emerald-700',
  warning: 'bg-amber-100 text-amber-800',
  danger: 'bg-red-100 text-red-700',
};

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', badgeTones[tone])}>{children}</span>
  );
}

export function PageHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex items-center justify-between gap-3">
      <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{title}</h1>
      {action}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-6 py-12 text-center">
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {description && <p className="max-w-sm text-sm text-slate-500">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between" role="alert">
      <p className="text-sm text-red-700">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function InlineError({ message }: { message: string }) {
  return (
    <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700" role="alert">
      {message}
    </p>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-lg bg-slate-200', className)} />;
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-20 w-full" />
      ))}
    </div>
  );
}

export function ProgressBar({ percent, full }: { percent: number; full?: boolean }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
      <div
        className={cx('h-full rounded-full transition-all', full ? 'bg-red-500' : 'bg-emerald-500')}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

const avatarPalette = [
  'bg-emerald-100 text-emerald-700',
  'bg-sky-100 text-sky-700',
  'bg-amber-100 text-amber-800',
  'bg-violet-100 text-violet-700',
  'bg-rose-100 text-rose-700',
  'bg-teal-100 text-teal-700',
];

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A colored initials avatar for a bank/card, deterministic per name so the same bank always gets the same color. */
export function BankAvatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const tone = avatarPalette[hashString(name) % avatarPalette.length];
  const sizeClass = size === 'sm' ? 'h-8 w-8 text-xs' : 'h-10 w-10 text-sm';
  return (
    <span className={cx('flex shrink-0 items-center justify-center rounded-full font-semibold', sizeClass, tone)}>{initials}</span>
  );
}

const cardGradients = [
  'from-emerald-600 to-teal-700',
  'from-slate-700 to-slate-900',
  'from-sky-600 to-blue-800',
  'from-amber-500 to-orange-700',
  'from-rose-500 to-red-700',
  'from-teal-500 to-cyan-800',
];

/** A deterministic gradient per bank name, used for the plastic-card visual. */
export function cardGradientFor(name: string): string {
  return cardGradients[hashString(name) % cardGradients.length];
}

/** A stylized plastic-card face: gradient background, chip glyph, bank + card name. Purely visual, no fabricated numbers. */
export interface CreditCardStat {
  label: string;
  value: string;
  warn?: boolean;
}

export function CreditCardFace({
  bank,
  name,
  muted,
  square = false,
  networkMark,
  availableLabel,
  availableValue,
  stats,
}: {
  bank: string;
  name: string;
  muted?: boolean;
  /** When embedded above a white body, keep the bottom edge square so the two sections read as one card. */
  square?: boolean;
  /** Top-right corner; a plain chip shape when there is none. */
  networkMark?: ReactNode;
  /** Shown in the card face's otherwise-empty middle, e.g. "Available credit" + a formatted amount. */
  availableLabel?: string;
  availableValue?: string;
  /** Small label/value pairs (credit limit, outstanding, utilisation, …), laid out in a fixed-width row so every card's height stays consistent. */
  stats?: CreditCardStat[];
}) {
  return (
    <div
      className={cx(
        'relative flex w-full flex-col justify-between gap-1.5 overflow-hidden bg-gradient-to-br p-3 text-white shadow-md sm:p-3.5',
        square ? 'rounded-t-2xl' : 'rounded-2xl',
        cardGradientFor(bank),
        muted && 'grayscale',
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-white/10"
      />
      <div className="relative flex items-start justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-white/80">{bank}</span>
        {networkMark || <span className="h-5 w-7 rounded-[4px] bg-white/25" aria-hidden="true" />}
      </div>
      {availableValue && (
        <div className="relative">
          <span className="text-[11px] font-medium uppercase tracking-wide text-white/70">{availableLabel}</span>
          <p className="font-mono text-xl font-bold tabular-nums tracking-tight sm:text-2xl">{availableValue}</p>
        </div>
      )}
      {stats && stats.length > 0 && (
        // A fixed grid (not flex-wrap) so the row never wraps to a second
        // line on one card but not another -- that was what made card
        // heights inconsistent the first time this was tried.
        <div className="relative grid grid-cols-3 gap-1.5">
          {stats.map((s) => (
            <div key={s.label} className="flex min-w-0 flex-col">
              <span className="truncate text-[10px] font-medium uppercase tracking-wide text-white/60">{s.label}</span>
              <span className={cx('font-mono text-[11px] font-semibold leading-tight tabular-nums sm:text-xs', s.warn ? 'text-amber-300' : 'text-white')}>
                {s.value}
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="relative truncate text-base font-semibold tracking-wide sm:text-lg">{name}</p>
    </div>
  );
}

export interface ComboboxItem {
  id: string;
  label: string;
  sublabel?: string;
}

interface ComboboxProps {
  items: readonly ComboboxItem[];
  value: string;
  onSelect: (id: string) => void;
  placeholder?: string;
  emptyText?: string;
  loading?: boolean;
  disabled?: boolean;
  /** When set, typing a name with no exact match offers "+ Add <name>", which creates it then selects it. */
  onCreate?: (name: string) => Promise<string>;
  /** Label for the create-new row, e.g. "category" so it reads "+ Add \"Foo\" as a new category". */
  createKind?: string;
  id?: string;
}

/** A searchable select: type to filter, pick an existing item, or (with onCreate) add a brand-new one. */
export function Combobox({
  items,
  value,
  onSelect,
  placeholder,
  emptyText = 'No matches',
  loading,
  disabled,
  onCreate,
  createKind = 'item',
  id,
}: ComboboxProps) {
  const selected = items.find((i) => i.id === value);
  const [query, setQuery] = useState(selected?.label ?? '');
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Keep the displayed text in sync when the selection changes from outside
  // (e.g. the form resets, or a merchant pick auto-fills the category).
  // Skipped when value is set but `items` has no matching entry yet: that's
  // a just-created item whose cache refetch hasn't landed, and handleCreate
  // has already set the display text directly -- clearing it here would
  // blank the field the instant the new category/merchant is picked.
  useEffect(() => {
    if (!value) {
      setQuery('');
    } else if (selected) {
      setQuery(selected.label);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, selected]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery(selected?.label ?? '');
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.label]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => i.label.toLowerCase().includes(q) || i.sublabel?.toLowerCase().includes(q));
  }, [items, query]);

  const exactMatch = items.some((i) => i.label.toLowerCase() === query.trim().toLowerCase());
  const canCreate = !!onCreate && query.trim().length > 0 && !exactMatch;

  async function handleCreate() {
    if (!onCreate) return;
    const name = query.trim();
    setCreating(true);
    try {
      const newId = await onCreate(name);
      onSelect(newId);
      setQuery(name);
      setOpen(false);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        id={id}
        className={fieldBase}
        value={query}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && !disabled && (
        <div className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {loading && <p className="px-3 py-2 text-sm text-slate-500">Loading…</p>}
          {!loading && filtered.length === 0 && !canCreate && <p className="px-3 py-2 text-sm text-slate-500">{emptyText}</p>}
          {!loading &&
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelect(item.id);
                  setQuery(item.label);
                  setOpen(false);
                }}
                className={cx(
                  'flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-emerald-50',
                  item.id === value && 'bg-emerald-50 font-medium text-emerald-700',
                )}
              >
                <span>{item.label}</span>
                {item.sublabel && <span className="text-xs text-slate-500">{item.sublabel}</span>}
              </button>
            ))}
          {!loading && canCreate && (
            <button
              type="button"
              onClick={handleCreate}
              disabled={creating}
              className="flex w-full items-center gap-1.5 border-t border-slate-100 px-3 py-2 text-left text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-60"
            >
              <PlusCircleGlyph />
              {creating ? 'Adding…' : `Add "${query.trim()}" as a new ${createKind}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function PlusCircleGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4 shrink-0">
      <circle cx="12" cy="12" r="9.5" />
      <line x1="12" y1="8" x2="12" y2="16" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  );
}

/** A numbered section heading, for a multi-step form -- gives the eye a clear top-to-bottom order. */
export function StepHeading({ step, title, subtitle }: { step: number; title: string; subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
        {step}
      </span>
      <div>
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
    </div>
  );
}

/** A two-option pill toggle, for a field with exactly two choices (e.g. Online/Offline). */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-1">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={cx(
            'rounded-md px-2 py-1 text-xs font-medium transition-colors sm:px-4 sm:py-1.5 sm:text-sm',
            value === opt.value ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-700',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/** A number input with a fixed currency prefix, so the amount is visually unambiguous instead of a bare box of digits. */
export function AmountInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm font-medium text-slate-400">₹</span>
      <input inputMode="decimal" className={cx(fieldBase, 'pl-7 font-medium', className)} {...props} />
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-10 sm:items-center sm:pt-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-2xl rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-full p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
          >
            <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" stroke="currentColor" strokeWidth={1.5}>
              <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="max-h-[85vh] overflow-y-auto p-3 sm:p-4">{children}</div>
      </div>
    </div>
  );
}
