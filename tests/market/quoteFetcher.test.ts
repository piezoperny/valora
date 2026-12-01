// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchEtfQuote,
  refreshHoldingsQuotes,
} from '../../src/market/quoteFetcher';
import type { Holding } from '../../src/types/models';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Market: Live ETF Quote Fetcher', () => {
  it('fetches quote from TwelveData REST API', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ price: '47.25' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchEtfQuote({
      provider: 'twelvedata',
      ticker: 'SWRD.AS',
      apiKey: 'td-demo',
    });

    expect(res.provider).toBe('twelvedata');
    expect(res.ticker).toBe('SWRD.AS');
    expect(res.price).toBeCloseTo(47.25, 2);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.twelvedata.com/price?symbol=SWRD.AS&apikey=td-demo',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('fetches quote from Finnhub REST API', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ c: 128.4, d: 0.5, dp: 0.39 }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchEtfQuote({
      provider: 'finnhub',
      ticker: 'VWCE.MI',
      apiKey: 'fh-demo',
    });

    expect(res.provider).toBe('finnhub');
    expect(res.price).toBeCloseTo(128.4, 2);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://finnhub.io/api/v1/quote?symbol=VWCE.MI&token=fh-demo',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('throws on missing API key, HTTP 429, or invalid price payload', async () => {
    await expect(
      fetchEtfQuote({
        provider: 'twelvedata',
        ticker: 'SWRD.AS',
        apiKey: '',
      }),
    ).rejects.toThrow();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({}) }),
    );
    await expect(
      fetchEtfQuote({
        provider: 'twelvedata',
        ticker: 'SWRD.AS',
        apiKey: 'demo',
      }),
    ).rejects.toThrow();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'error', message: 'Invalid symbol' }),
      }),
    );
    await expect(
      fetchEtfQuote({
        provider: 'twelvedata',
        ticker: 'BAD',
        apiKey: 'demo',
      }),
    ).rejects.toThrow('Invalid symbol');
  });

  it('refreshes active non-archived holdings and collects per-holding errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('SWRD.AS')) {
          return { ok: true, json: async () => ({ price: '49.10' }) };
        }
        return { ok: false, status: 500, json: async () => ({}) };
      }),
    );

    const holdings: Holding[] = [
      {
        id: 'h1',
        symbol: 'SWRD',
        quote_ticker: 'SWRD.AS',
        exchange_label: 'AMS:SWRD',
        name: 'SPDR MSCI World',
        asset_class: 'etf',
        portfolio_group: 'Core Portfolio',
        currency: 'EUR',
        metadata_json: JSON.stringify({
          legacyCurrentShares: 100,
          legacyLastUnitPrice: 46.92,
          legacyYtdStartPrice: 40,
        }),
        sort_order: 0,
        is_archived: 0,
        updated_at_ms: 1,
        deleted_at_ms: null,
      },
      {
        id: 'h2',
        symbol: 'VWCE',
        quote_ticker: 'VWCE.MI',
        exchange_label: 'BIT:VWCE',
        name: 'Vanguard FTSE All-World',
        asset_class: 'etf',
        portfolio_group: 'Core Portfolio',
        currency: 'EUR',
        metadata_json: JSON.stringify({
          legacyCurrentShares: 10,
          legacyLastUnitPrice: 120,
          legacyYtdStartPrice: 100,
        }),
        sort_order: 1,
        is_archived: 0,
        updated_at_ms: 1,
        deleted_at_ms: null,
      },
    ];

    const res = await refreshHoldingsQuotes(holdings, {
      provider: 'twelvedata',
      apiKey: 'demo',
    });

    expect(res.updated.length).toBe(1);
    expect(res.updated[0].holdingId).toBe('h1');
    expect(res.updated[0].price).toBeCloseTo(49.1, 2);
    expect(res.errors.length).toBe(1);
    expect(res.errors[0].holdingId).toBe('h2');
  });
});
