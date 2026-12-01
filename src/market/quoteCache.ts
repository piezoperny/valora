import type { Holding, HoldingMetadata } from '../types/models';

export const QUOTE_CACHE_STORAGE_KEY = 'valora_quote_cache_v1';

export interface CachedQuote {
  price: number;
  updatedAt: string;
  ytdStartPrice?: number;
  symbol: string;
}

export type QuoteCacheMap = Record<string, CachedQuote>;

let memoryFallbackCache: QuoteCacheMap = {};

function readRawCache(): QuoteCacheMap {
  if (typeof localStorage === 'undefined') {
    return { ...memoryFallbackCache };
  }
  try {
    const raw = localStorage.getItem(QUOTE_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as QuoteCacheMap;
    }
    return {};
  } catch {
    return {};
  }
}

function writeRawCache(cache: QuoteCacheMap): void {
  if (typeof localStorage === 'undefined') {
    memoryFallbackCache = { ...cache };
    return;
  }
  try {
    localStorage.setItem(QUOTE_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

export function getQuoteCache(): QuoteCacheMap {
  return readRawCache();
}

export function getHoldingQuote(holdingId: string): CachedQuote | null {
  const cache = readRawCache();
  return cache[holdingId] ?? null;
}

export function setHoldingQuote(holdingId: string, entry: CachedQuote): QuoteCacheMap {
  const cache = readRawCache();
  cache[holdingId] = entry;
  writeRawCache(cache);
  return cache;
}

export function setBatchQuotes(
  entries: ReadonlyArray<{
    holdingId: string;
    symbol: string;
    price: number;
    updatedAt: string;
    ytdStartPrice?: number;
  }>,
): QuoteCacheMap {
  const cache = readRawCache();
  for (const item of entries) {
    const existing = cache[item.holdingId];
    cache[item.holdingId] = {
      price: item.price,
      updatedAt: item.updatedAt,
      symbol: item.symbol,
      ...(item.ytdStartPrice !== undefined
        ? { ytdStartPrice: item.ytdStartPrice }
        : existing?.ytdStartPrice !== undefined
          ? { ytdStartPrice: existing.ytdStartPrice }
          : {}),
    };
  }
  writeRawCache(cache);
  return cache;
}

export function clearQuoteCache(): void {
  memoryFallbackCache = {};
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(QUOTE_CACHE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Hydrates `quoteCache` from `holdings.metadata_json.legacyLastUnitPrice` (populated
 * during v1 -> v2 migration) if the local quote cache is currently empty.
 */
export function hydrateQuoteCacheFromLegacyHoldings(holdings: readonly Holding[]): QuoteCacheMap {
  const existing = readRawCache();
  if (Object.keys(existing).length > 0) {
    return existing;
  }

  const hydrated: QuoteCacheMap = {};
  const today = new Date().toISOString().slice(0, 10);

  for (const h of holdings) {
    if (!h.metadata_json || h.metadata_json === '{}') continue;
    try {
      const meta = JSON.parse(h.metadata_json) as HoldingMetadata;
      const legacyPrice = Number(meta.legacyLastUnitPrice ?? 0);
      const legacyYtd = Number(meta.legacyYtdStartPrice ?? 0);
      if (Number.isFinite(legacyPrice) && legacyPrice > 0) {
        hydrated[h.id] = {
          price: legacyPrice,
          updatedAt: today,
          symbol: h.symbol,
          ...(Number.isFinite(legacyYtd) && legacyYtd > 0 ? { ytdStartPrice: legacyYtd } : {}),
        };
      }
    } catch {
      // ignore malformed metadata_json
    }
  }

  if (Object.keys(hydrated).length > 0) {
    writeRawCache(hydrated);
  }
  return hydrated;
}
