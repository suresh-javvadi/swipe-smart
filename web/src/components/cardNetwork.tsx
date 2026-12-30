import { Select } from './ui';

// Mirrors the CardNetwork enum in api/prisma/schema.prisma.
const networkLabels = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
  RUPAY: 'RuPay',
  AMEX: 'American Express',
  DINERS_CLUB: 'Diners Club',
  OTHER: 'Other',
} as const;

export type CardNetwork = keyof typeof networkLabels;

export function networkLabel(network: CardNetwork): string {
  return networkLabels[network];
}

export function NetworkSelect({ id, value, onChange }: { id: string; value: CardNetwork | null; onChange: (network: CardNetwork | null) => void }) {
  return (
    <Select id={id} value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as CardNetwork | null)}>
      <option value="">Not specified</option>
      {Object.entries(networkLabels).map(([network, label]) => (
        <option key={network} value={network}>
          {label}
        </option>
      ))}
    </Select>
  );
}

/** The network's mark as it would appear on a plastic card, drawn for a dark background. */
export function NetworkMark({ network }: { network: CardNetwork }) {
  const label = networkLabel(network);
  switch (network) {
    case 'VISA':
      return <span className="text-lg font-extrabold italic leading-5 tracking-tight">VISA</span>;
    case 'MASTERCARD':
      return (
        <svg viewBox="0 0 32 20" className="h-5 w-8" role="img" aria-label={label}>
          <circle cx="10" cy="10" r="10" fill="#eb001b" />
          <circle cx="22" cy="10" r="10" fill="#f79e1b" />
          <path d="M16 2a10 10 0 0 1 0 16 10 10 0 0 1 0-16Z" fill="#ff5f00" />
        </svg>
      );
    case 'RUPAY':
      return (
        <span className="flex items-center gap-0.5 text-base font-bold italic leading-5">
          RuPay
          <svg viewBox="0 0 12 14" className="h-3.5 w-3" aria-hidden="true">
            <path d="M5 0l6 7-6 7z" fill="#22c55e" />
            <path d="M1 0l6 7-6 7z" fill="#f97316" />
          </svg>
        </span>
      );
    case 'AMEX':
      return (
        <span className="rounded-[3px] bg-sky-600 px-1 text-xs font-extrabold leading-5 tracking-wide" title={label}>
          AMEX
        </span>
      );
    default:
      return <span className="text-xs font-semibold leading-5">{label}</span>;
  }
}
