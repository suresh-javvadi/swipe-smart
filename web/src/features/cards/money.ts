// CLAUDE.md: "Store money as integer paise." The API only ever sees
// paise; these helpers are purely for displaying/entering rupees in the
// UI.
export function paiseToRupeesString(paise: number): string {
  return (paise / 100).toFixed(2);
}

/** Returns null if the input isn't a valid non-negative rupee amount. */
export function rupeesStringToPaise(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const rupees = Number(trimmed);
  if (!Number.isFinite(rupees) || rupees < 0) return null;
  return Math.round(rupees * 100);
}

export function formatPaiseAsRupees(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
