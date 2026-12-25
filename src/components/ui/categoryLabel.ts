/**
 * Returns a clean, trimmed category label without forcing Title Case so
 * visual casing is controlled consistently via CSS `lowercase` while keeping
 * underlying DOM text stable for tests.
 */
export function formatCategoryLabel(raw: string | null | undefined, fallback = 'Uncategorized'): string {
  const trimmed = (raw ?? '').trim();
  return trimmed || fallback;
}
