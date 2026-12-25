/**
 * Normalizes category labels consistently across Dashboard widgets and
 * Transactions (Ledger) so lowercase stored names (e.g. "groceries") render
 * in clean sentence case ("Groceries") without altering acronyms or existing
 * mixed-case labels (e.g. "TV & Streaming").
 */
export function formatCategoryLabel(raw: string | null | undefined, fallback = 'Uncategorized'): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}
