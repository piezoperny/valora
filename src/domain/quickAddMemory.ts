/**
 * Pure TypeScript Quick-Add Memory & 1-Tap Templates engine (`src/domain/quickAddMemory.ts`).
 *
 * - Builds a privacy-safe (zero monetary amounts) payee/note -> category memory from active
 *   leaf transactions, ranked by match quality, frequency, and recency.
 * - Manages pinned 1-tap transaction templates persisted in `financial_settings`
 *   under `quick_add_templates_json` (100% SCHEMA_VERSION = 4 Drive-sync compatible).
 */

import type { Category, Transaction } from '../types/models';

export const QUICK_ADD_TEMPLATES_SETTING_KEY = 'quick_add_templates_json';
export const MAX_QUICK_ADD_TEMPLATES = 24;

export type QuickAddBaseType = 'withdrawal' | 'deposit';

export interface QuickAddMemoryEntry {
  normalizedNote: string;
  note: string;
  type: QuickAddBaseType;
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  count: number;
  lastUsedDate: string;
  lastUsedUpdatedAtMs: number;
}

export interface QuickAddTemplate {
  id: string;
  label: string;
  type: QuickAddBaseType;
  /** Positive magnitude, or null when the user prefers to enter the amount each time */
  amount: number | null;
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  notes: string;
}

export interface UpsertQuickAddTemplateInput {
  id?: string;
  label: string;
  type: QuickAddBaseType;
  amount: number | null;
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  notes: string;
}

const SPLIT_PEOPLE_SUFFIX_RE = /\s*\(split\s+\d+\/\d+\s+of\s+[^)]+\)\s*$/i;

/** Strips auto-appended split-among-people suffixes and collapses whitespace. */
export function cleanNoteForMemory(raw: string): string {
  return raw
    .replace(SPLIT_PEOPLE_SUFFIX_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNoteKey(raw: string): string {
  return cleanNoteForMemory(raw).toLowerCase();
}

function isNewerUsage(
  candidateDate: string,
  candidateUpdatedAtMs: number,
  currentDate: string,
  currentUpdatedAtMs: number,
): boolean {
  if (candidateDate !== currentDate) {
    return candidateDate > currentDate;
  }
  return candidateUpdatedAtMs >= currentUpdatedAtMs;
}

/**
 * Aggregates active leaf transactions (`deleted_at_ms === null`, `type !== 'split_parent'`)
 * with non-empty notes into a deduplicated payee/note -> category memory list.
 * Never retains monetary amounts.
 */
export function buildQuickAddMemory(
  transactions: readonly Transaction[],
  categories?: readonly Category[],
): QuickAddMemoryEntry[] {
  const activeCatById = new Map<string, Category>();
  const activeCatByPair = new Map<string, Category>();

  if (categories) {
    for (const c of categories) {
      if (c.deleted_at_ms !== null || c.is_archived !== 0) continue;
      activeCatById.set(c.id, c);
      const pairKey = `${c.type}:${c.primary_name.toLowerCase()}::${c.secondary_name.toLowerCase()}`;
      if (!activeCatByPair.has(pairKey)) {
        activeCatByPair.set(pairKey, c);
      }
    }
  }

  const map = new Map<string, QuickAddMemoryEntry>();

  for (const tx of transactions) {
    if (tx.deleted_at_ms !== null) continue;
    if (tx.type === 'split_parent') continue;

    const cleaned = cleanNoteForMemory(tx.notes ?? '');
    if (!cleaned) continue;

    const normalizedNote = cleaned.toLowerCase();
    const baseType: QuickAddBaseType =
      tx.type === 'deposit' || tx.amount > 0 ? 'deposit' : 'withdrawal';
    const catType = baseType === 'deposit' ? 'income' : 'expense';

    let resolvedCategoryId = tx.category_id;
    let resolvedPrimary = tx.primary_category;
    let resolvedSecondary = tx.secondary_category;

    if (categories && categories.length > 0) {
      const byId = tx.category_id ? activeCatById.get(tx.category_id) : undefined;
      if (byId && byId.type === catType) {
        resolvedCategoryId = byId.id;
        resolvedPrimary = byId.primary_name;
        resolvedSecondary = byId.secondary_name;
      } else {
        const pairKey = `${catType}:${tx.primary_category.toLowerCase()}::${tx.secondary_category.toLowerCase()}`;
        const byPair = activeCatByPair.get(pairKey);
        if (byPair) {
          resolvedCategoryId = byPair.id;
          resolvedPrimary = byPair.primary_name;
          resolvedSecondary = byPair.secondary_name;
        }
      }
    }

    const existing = map.get(normalizedNote);
    if (!existing) {
      map.set(normalizedNote, {
        normalizedNote,
        note: cleaned,
        type: baseType,
        category_id: resolvedCategoryId,
        primary_category: resolvedPrimary,
        secondary_category: resolvedSecondary,
        count: 1,
        lastUsedDate: tx.date,
        lastUsedUpdatedAtMs: tx.updated_at_ms,
      });
    } else {
      existing.count += 1;
      if (
        isNewerUsage(
          tx.date,
          tx.updated_at_ms,
          existing.lastUsedDate,
          existing.lastUsedUpdatedAtMs,
        )
      ) {
        existing.note = cleaned;
        existing.type = baseType;
        existing.category_id = resolvedCategoryId;
        existing.primary_category = resolvedPrimary;
        existing.secondary_category = resolvedSecondary;
        existing.lastUsedDate = tx.date;
        existing.lastUsedUpdatedAtMs = tx.updated_at_ms;
      }
    }
  }

  return Array.from(map.values());
}

function compareRecencyAndFrequency(
  a: QuickAddMemoryEntry,
  b: QuickAddMemoryEntry,
  preferredType?: QuickAddBaseType,
): number {
  if (preferredType) {
    const aMatch = a.type === preferredType ? 1 : 0;
    const bMatch = b.type === preferredType ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
  }
  if (a.count !== b.count) {
    // Combine frequency and recency: frequent merchants rise, recent ties win
    const freqDiff = Math.log2(b.count + 1) - Math.log2(a.count + 1);
    if (Math.abs(freqDiff) >= 0.5) {
      return freqDiff > 0 ? 1 : -1;
    }
  }
  if (a.lastUsedDate !== b.lastUsedDate) {
    return b.lastUsedDate.localeCompare(a.lastUsedDate);
  }
  if (a.lastUsedUpdatedAtMs !== b.lastUsedUpdatedAtMs) {
    return b.lastUsedUpdatedAtMs - a.lastUsedUpdatedAtMs;
  }
  if (a.count !== b.count) return b.count - a.count;
  return a.note.localeCompare(b.note);
}

/**
 * Ranks up to `limit` (default 5) note/payee suggestions for Quick-Add autocomplete.
 * - Empty query: returns top frequent & recent notes (with optional `txType` preference).
 * - Non-empty query: ranks exact -> prefix -> word-start -> substring matches.
 */
export function rankQuickAddSuggestions(
  memory: readonly QuickAddMemoryEntry[],
  query: string,
  options?: {
    limit?: number;
    txType?: QuickAddBaseType;
  },
): QuickAddMemoryEntry[] {
  const limit = Math.max(1, options?.limit ?? 5);
  const preferredType = options?.txType;
  const normQuery = query.trim().replace(/\s+/g, ' ').toLowerCase();

  if (!normQuery) {
    return memory
      .slice()
      .sort((a, b) => compareRecencyAndFrequency(a, b, preferredType))
      .slice(0, limit);
  }

  const scored: Array<{ entry: QuickAddMemoryEntry; tier: number }> = [];
  for (const entry of memory) {
    const idx = entry.normalizedNote.indexOf(normQuery);
    if (idx === -1) continue;

    let tier = 3; // substring
    if (entry.normalizedNote === normQuery) {
      tier = 0; // exact
    } else if (idx === 0) {
      tier = 1; // prefix
    } else if (entry.normalizedNote[idx - 1] === ' ') {
      tier = 2; // word-boundary
    }
    scored.push({ entry, tier });
  }

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return compareRecencyAndFrequency(a.entry, b.entry, preferredType);
  });

  return scored.slice(0, limit).map((s) => s.entry);
}

/**
 * Finds a high-confidence category auto-match when typing 2+ characters in Notes.
 * - Exact normalized match always wins.
 * - Prefix matches win if unambiguous (single match, all prefix matches share the same
 *   type + primary + secondary category, or top prefix match clearly dominates).
 */
export function findAutoMatchMemory(
  memory: readonly QuickAddMemoryEntry[],
  query: string,
): QuickAddMemoryEntry | null {
  const normQuery = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (normQuery.length < 2) return null;

  const exact = memory.find((m) => m.normalizedNote === normQuery);
  if (exact) return exact;

  const prefixMatches = memory
    .filter((m) => m.normalizedNote.startsWith(normQuery))
    .sort((a, b) => compareRecencyAndFrequency(a, b));

  if (prefixMatches.length === 0) return null;
  if (prefixMatches.length === 1) return prefixMatches[0];

  const first = prefixMatches[0];
  const allSameCategory = prefixMatches.every(
    (m) =>
      m.type === first.type &&
      m.primary_category === first.primary_category &&
      m.secondary_category === first.secondary_category,
  );
  if (allSameCategory) return first;

  const second = prefixMatches[1];
  if (first.count >= 2 && first.count >= second.count * 2) {
    return first;
  }

  return null;
}

// ============================================================================
// Pinned 1-Tap Templates (`financial_settings['quick_add_templates_json']`)
// ============================================================================

function normalizeOptionalAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

export function parseQuickAddTemplates(raw?: string): QuickAddTemplate[] {
  if (!raw || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const seenIds = new Set<string>();
  const result: QuickAddTemplate[] = [];

  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    if (!id || !label || seenIds.has(id)) continue;

    const type: QuickAddBaseType = obj.type === 'deposit' ? 'deposit' : 'withdrawal';
    const primary =
      typeof obj.primary_category === 'string' ? obj.primary_category.trim() : '';
    if (!primary) continue;

    const secondary =
      typeof obj.secondary_category === 'string' ? obj.secondary_category.trim() : '';
    const categoryId =
      typeof obj.category_id === 'string' && obj.category_id.trim()
        ? obj.category_id.trim()
        : null;
    const notes = typeof obj.notes === 'string' ? obj.notes.trim() : '';
    const amount = normalizeOptionalAmount(obj.amount);

    seenIds.add(id);
    result.push({
      id,
      label,
      type,
      amount,
      category_id: categoryId,
      primary_category: primary,
      secondary_category: secondary,
      notes,
    });

    if (result.length >= MAX_QUICK_ADD_TEMPLATES) break;
  }

  return result;
}

export function serializeQuickAddTemplates(
  templates: readonly QuickAddTemplate[],
): string {
  return JSON.stringify(templates.slice(0, MAX_QUICK_ADD_TEMPLATES));
}

function generateTemplateId(label: string, existingIds: ReadonlySet<string>): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const base = `tpl-${slug || 'preset'}`;
  if (!existingIds.has(base)) return base;
  let suffix = 2;
  while (existingIds.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function upsertQuickAddTemplate(
  templates: readonly QuickAddTemplate[],
  input: UpsertQuickAddTemplateInput,
): QuickAddTemplate[] {
  const label = input.label.trim();
  const primary = input.primary_category.trim();
  if (!label || !primary) return templates.slice();

  const existingIds = new Set(templates.map((t) => t.id));
  const id = input.id?.trim() || generateTemplateId(label, existingIds);

  const normalized: QuickAddTemplate = {
    id,
    label,
    type: input.type === 'deposit' ? 'deposit' : 'withdrawal',
    amount: normalizeOptionalAmount(input.amount),
    category_id: input.category_id?.trim() || null,
    primary_category: primary,
    secondary_category: input.secondary_category.trim(),
    notes: input.notes.trim(),
  };

  const idx = templates.findIndex((t) => t.id === id);
  if (idx !== -1) {
    const next = templates.slice();
    next[idx] = normalized;
    return next;
  }

  return [...templates, normalized].slice(0, MAX_QUICK_ADD_TEMPLATES);
}

export function deleteQuickAddTemplate(
  templates: readonly QuickAddTemplate[],
  id: string,
): QuickAddTemplate[] {
  return templates.filter((t) => t.id !== id);
}

export function reorderQuickAddTemplate(
  templates: readonly QuickAddTemplate[],
  id: string,
  direction: 'left' | 'right',
): QuickAddTemplate[] {
  const idx = templates.findIndex((t) => t.id === id);
  if (idx === -1) return templates.slice();
  const targetIdx = direction === 'left' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= templates.length) return templates.slice();
  const next = templates.slice();
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export function createTemplateInputFromTransaction(
  tx: Transaction,
  options?: { label?: string; includeAmount?: boolean },
): UpsertQuickAddTemplateInput {
  const cleanedNote = cleanNoteForMemory(tx.notes ?? '');
  const fallbackLabel = cleanedNote || tx.secondary_category || tx.primary_category || 'Preset';
  const label = options?.label?.trim() || fallbackLabel;
  const includeAmount = options?.includeAmount ?? true;
  const type: QuickAddBaseType =
    tx.type === 'deposit' || tx.amount > 0 ? 'deposit' : 'withdrawal';
  const absAmount = Math.abs(tx.amount);

  return {
    label,
    type,
    amount: includeAmount && Number.isFinite(absAmount) && absAmount > 0 ? absAmount : null,
    category_id: tx.category_id,
    primary_category: tx.primary_category || 'Other',
    secondary_category: tx.secondary_category || '',
    notes: cleanedNote,
  };
}
