import type { Holding } from '../types/models';
import { setBatchQuotes } from './quoteCache';

export type QuoteProvider = 'twelvedata' | 'finnhub';

export interface QuoteApiConfig {
  provider: QuoteProvider;
  apiKey: string;
}

export interface FetchEtfQuoteParams {
  provider: QuoteProvider;
  ticker: string;
  apiKey: string;
}

export interface EtfQuoteResult {
  ticker: string;
  price: number;
  provider: QuoteProvider;
  timestamp: string;
}

export interface BatchQuoteResult {
  updated: Array<{
    holdingId: string;
    symbol: string;
    ticker: string;
    price: number;
    updatedAt: string;
  }>;
  errors: Array<{
    holdingId: string;
    symbol: string;
    ticker: string;
    error: string;
  }>;
}

export class QuoteFetchError extends Error {
  readonly status?: number;
  readonly provider: QuoteProvider;

  constructor(message: string, provider: QuoteProvider, status?: number) {
    super(message);
    this.name = 'QuoteFetchError';
    this.provider = provider;
    this.status = status;
  }
}

const PROVIDER_STORAGE_KEY = 'valora_quote_provider';
const API_KEY_STORAGE_KEY = 'valora_quote_api_key';

export function getQuoteConfig(): QuoteApiConfig {
  if (typeof localStorage === 'undefined') {
    return { provider: 'twelvedata', apiKey: '' };
  }
  try {
    const rawProvider = localStorage.getItem(PROVIDER_STORAGE_KEY);
    const provider: QuoteProvider =
      rawProvider === 'finnhub' ? 'finnhub' : 'twelvedata';
    const apiKey = localStorage.getItem(API_KEY_STORAGE_KEY) ?? '';
    return { provider, apiKey };
  } catch {
    return { provider: 'twelvedata', apiKey: '' };
  }
}

export function saveQuoteConfig(config: QuoteApiConfig): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PROVIDER_STORAGE_KEY, config.provider);
    if (config.apiKey.trim()) {
      localStorage.setItem(API_KEY_STORAGE_KEY, config.apiKey.trim());
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearQuoteConfig(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(PROVIDER_STORAGE_KEY);
    localStorage.removeItem(API_KEY_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function fetchEtfQuote(
  params: FetchEtfQuoteParams,
): Promise<EtfQuoteResult> {
  const provider = params.provider;
  const ticker = params.ticker.trim();
  const apiKey = params.apiKey.trim();

  if (!ticker) {
    throw new QuoteFetchError('ETF quote ticker is required.', provider);
  }
  if (!apiKey) {
    throw new QuoteFetchError(
      'API key is required to fetch live quotes. Configure one in Vault or update unit prices manually.',
      provider,
    );
  }

  const url =
    provider === 'twelvedata'
      ? `https://api.twelvedata.com/price?symbol=${encodeURIComponent(ticker)}&apikey=${encodeURIComponent(apiKey)}`
      : `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${encodeURIComponent(apiKey)}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    throw new QuoteFetchError(
      `Network error fetching quote for ${ticker}: ${err instanceof Error ? err.message : String(err)}`,
      provider,
    );
  }

  if (!response.ok) {
    throw new QuoteFetchError(
      `Quote API returned HTTP ${response.status} for ${ticker}`,
      provider,
      response.status,
    );
  }

  let data: Record<string, unknown>;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new QuoteFetchError(
      `Invalid JSON response for ${ticker}`,
      provider,
    );
  }

  if (provider === 'twelvedata') {
    if (data.status === 'error') {
      const msg =
        typeof data.message === 'string'
          ? data.message
          : 'TwelveData API error';
      throw new QuoteFetchError(msg, provider);
    }
    const rawPrice = data.price;
    const price =
      typeof rawPrice === 'number'
        ? rawPrice
        : typeof rawPrice === 'string'
          ? Number(rawPrice)
          : NaN;
    if (!Number.isFinite(price) || price <= 0) {
      throw new QuoteFetchError(
        `No valid price returned by TwelveData for ${ticker}`,
        provider,
      );
    }
    return {
      ticker,
      price,
      provider,
      timestamp: new Date().toISOString(),
    };
  }

  // Finnhub returns { c: currentPrice, d: change, dp: percentChange, ... }
  if (typeof data.error === 'string' && data.error) {
    throw new QuoteFetchError(data.error, provider);
  }
  const rawC = data.c;
  const price =
    typeof rawC === 'number'
      ? rawC
      : typeof rawC === 'string'
        ? Number(rawC)
        : NaN;
  if (!Number.isFinite(price) || price <= 0) {
    throw new QuoteFetchError(
      `No valid price returned by Finnhub for ${ticker}`,
      provider,
    );
  }
  return {
    ticker,
    price,
    provider,
    timestamp: new Date().toISOString(),
  };
}

export async function refreshHoldingsQuotes(
  holdings: readonly Holding[],
  config: QuoteApiConfig,
): Promise<BatchQuoteResult> {
  const updated: BatchQuoteResult['updated'] = [];
  const errors: BatchQuoteResult['errors'] = [];
  const activeHoldings = holdings.filter(
    (h) => !h.is_archived && h.deleted_at_ms === null,
  );

  for (const h of activeHoldings) {
    const ticker = (h.quote_ticker || h.symbol).trim();
    try {
      const quote = await fetchEtfQuote({
        provider: config.provider,
        ticker,
        apiKey: config.apiKey,
      });
      updated.push({
        holdingId: h.id,
        symbol: h.symbol,
        ticker,
        price: quote.price,
        updatedAt: quote.timestamp.slice(0, 10),
      });
    } catch (err) {
      errors.push({
        holdingId: h.id,
        symbol: h.symbol,
        ticker,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (updated.length > 0) {
    setBatchQuotes(updated);
  }

  return { updated, errors };
}
