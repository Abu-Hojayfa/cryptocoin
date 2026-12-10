/**
 * CoinGecko provider — crypto list/quotes on the free, keyless tier.
 *
 * Endpoints (public):
 *   GET /api/v3/coins/markets?vs_currency=usd&ids=<id>
 *   GET /api/v3/coins/<id>/ohlc?vs_currency=usd&days=<n>
 *
 * The free tier is aggressively rate-limited: HTTP 429 is surfaced as a
 * typed RateLimitError so the app can show cached/delayed data instead of
 * crashing (SPEC.md §4). Bars come from the OHLC endpoint, which has NO
 * volume — Bar.v is 0 for this provider, and days granularity is coarse
 * (30m bars for 1–2 days, 4h bars for 3–30 days, 4d bars beyond). Prefer
 * Binance for intraday bars; CoinGecko is the fallback / list source.
 */

import { getSymbol, searchCatalogue } from '../core/symbols';
import {
  MarketDataError,
  ProviderHttpError,
  RateLimitError,
  UnknownSymbolError,
} from '../core/types';
import type {
  Bar,
  BarsRange,
  MarketDataProvider,
  Quote,
  SessionState,
  SymbolId,
  SymbolInfo,
  Timeframe,
} from '../core/types';

const PROVIDER = 'coingecko' as const;
const DEFAULT_BASE_URL = 'https://api.coingecko.com/api/v3';

type FetchFn = typeof fetch;

export interface CoinGeckoProviderOptions {
  baseUrl?: string;
  /** Optional demo/pro API key (header x-cg-demo-api-key). Never hardcode one. */
  apiKey?: string;
  fetchFn?: FetchFn;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** CoinGecko OHLC `days` buckets — the closest bucket that covers the request. */
function ohlcDays(tf: Timeframe, limit: number): number {
  if (tf === '1w' || tf === '1d') return 365;
  if (tf === '4h') return 90;
  if (limit > 48) return 7;
  return 1;
}

export class CoinGeckoProvider implements MarketDataProvider {
  readonly id = PROVIDER;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly fetchFn: FetchFn;

  constructor(options: CoinGeckoProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private coinId(symbol: SymbolId): string {
    const info = getSymbol(symbol);
    const mapped = info?.providerSymbols.coingecko;
    if (!info || !mapped) throw new UnknownSymbolError(symbol, PROVIDER);
    return mapped;
  }

  private async getJson(path: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        headers: this.apiKey ? { 'x-cg-demo-api-key': this.apiKey } : undefined,
      });
    } catch (err) {
      throw new MarketDataError(
        `Network error calling CoinGecko: ${err instanceof Error ? err.message : String(err)}`,
        PROVIDER,
      );
    }
    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after');
      const seconds = retryAfter ? Number(retryAfter) : NaN;
      // Free tier without a header: a 60s backoff is a sane default hint.
      throw new RateLimitError(PROVIDER, Number.isFinite(seconds) ? seconds * 1000 : 60_000);
    }
    if (!res.ok) throw new ProviderHttpError(PROVIDER, res.status);
    return (await res.json()) as unknown;
  }

  async getQuote(symbol: SymbolId): Promise<Quote> {
    const id = this.coinId(symbol);
    const raw = await this.getJson(
      `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(id)}&price_change_percentage=24h`,
    );
    if (!Array.isArray(raw) || raw.length === 0 || !isRecord(raw[0])) {
      throw new MarketDataError(`CoinGecko returned no market row for "${symbol}".`, PROVIDER);
    }
    const row = raw[0];
    const price = num(row['current_price']);
    if (price === undefined) throw new MarketDataError('CoinGecko market row had no current_price.', PROVIDER);
    const lastUpdated = typeof row['last_updated'] === 'string' ? Date.parse(row['last_updated']) : NaN;
    return {
      symbol,
      price,
      change24h: num(row['price_change_24h']),
      changePct24h: num(row['price_change_percentage_24h']),
      high24h: num(row['high_24h']),
      low24h: num(row['low_24h']),
      volume24h: num(row['total_volume']),
      timestamp: Number.isFinite(lastUpdated) ? lastUpdated : Date.now(),
      provider: PROVIDER,
    };
  }

  async getBars(symbol: SymbolId, tf: Timeframe, range: BarsRange = {}): Promise<Bar[]> {
    const id = this.coinId(symbol);
    const days = ohlcDays(tf, range.limit ?? 500);
    const raw = await this.getJson(
      `/coins/${encodeURIComponent(id)}/ohlc?vs_currency=usd&days=${days}`,
    );
    if (!Array.isArray(raw)) throw new MarketDataError('Unexpected CoinGecko OHLC payload.', PROVIDER);
    const bars: Bar[] = [];
    for (const row of raw) {
      // OHLC row: [timestamp, open, high, low, close] — no volume on this endpoint.
      if (!Array.isArray(row) || row.length < 5) continue;
      const t = num(row[0]);
      const o = num(row[1]);
      const h = num(row[2]);
      const l = num(row[3]);
      const c = num(row[4]);
      if (t === undefined || o === undefined || h === undefined || l === undefined || c === undefined) continue;
      if (range.start !== undefined && t < range.start) continue;
      if (range.end !== undefined && t > range.end) continue;
      bars.push({ t, o, h, l, c, v: 0 });
    }
    const limit = range.limit;
    return limit !== undefined && bars.length > limit ? bars.slice(bars.length - limit) : bars;
  }

  async searchSymbols(query: string): Promise<SymbolInfo[]> {
    // Catalogue-only for the starter set (SPEC.md §3). CoinGecko's /search
    // covers thousands more coins; wiring it in is a Phase-1 extension,
    // deliberately not done here to stay inside the free rate limit.
    return searchCatalogue(query).filter((s) => s.providerSymbols.coingecko !== undefined);
  }

  async getSessionState(_symbol: SymbolId): Promise<SessionState> {
    return 'open'; // Crypto trades 24/7 (SPEC.md §3).
  }
}
