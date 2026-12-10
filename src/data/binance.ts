/**
 * Binance public REST provider — crypto quotes and bars. No API key.
 *
 * Endpoints (public market data):
 *   GET /api/v3/klines?symbol=BTCUSDT&interval=15m&limit=500
 *   GET /api/v3/ticker/24hr?symbol=BTCUSDT
 *
 * Note: Binance may be geo-restricted in some regions; callers should
 * treat failures as provider errors and fall back (e.g. CoinGecko).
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

const PROVIDER = 'binance' as const;
// Public market-data domain: api.binance.com geo-blocks some regions for
// data endpoints; data-api.binance.vision serves the same klines/ticker
// payloads for market data only (verified live 2026-12-04).
const DEFAULT_BASE_URL = 'https://data-api.binance.vision/api/v3';

const INTERVAL: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
  '1w': '1w',
};

type FetchFn = typeof fetch;

export interface BinanceProviderOptions {
  baseUrl?: string;
  /** Injectable for tests; defaults to the global fetch. */
  fetchFn?: FetchFn;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function toNumber(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return n;
}

export class BinanceProvider implements MarketDataProvider {
  readonly id = PROVIDER;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;

  constructor(options: BinanceProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private providerSymbol(symbol: SymbolId): string {
    const info = getSymbol(symbol);
    const mapped = info?.providerSymbols.binance;
    if (!info || !mapped) throw new UnknownSymbolError(symbol, PROVIDER);
    return mapped;
  }

  private async getJson(path: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`);
    } catch (err) {
      throw new MarketDataError(
        `Network error calling Binance: ${err instanceof Error ? err.message : String(err)}`,
        PROVIDER,
      );
    }
    if (res.status === 429 || res.status === 418) {
      const retryAfter = res.headers.get('retry-after');
      const seconds = retryAfter ? Number(retryAfter) : NaN;
      throw new RateLimitError(PROVIDER, Number.isFinite(seconds) ? seconds * 1000 : undefined);
    }
    if (!res.ok) {
      throw new ProviderHttpError(PROVIDER, res.status);
    }
    return (await res.json()) as unknown;
  }

  async getQuote(symbol: SymbolId): Promise<Quote> {
    const pair = this.providerSymbol(symbol);
    const raw = await this.getJson(`/ticker/24hr?symbol=${encodeURIComponent(pair)}`);
    if (!isRecord(raw)) throw new MarketDataError('Unexpected Binance ticker payload.', PROVIDER);
    const price = toNumber(raw['lastPrice']);
    if (!Number.isFinite(price)) {
      throw new MarketDataError('Binance ticker payload had no usable lastPrice.', PROVIDER);
    }
    const closeTime = toNumber(raw['closeTime']);
    return {
      symbol,
      price,
      bid: Number.isFinite(toNumber(raw['bidPrice'])) ? toNumber(raw['bidPrice']) : undefined,
      ask: Number.isFinite(toNumber(raw['askPrice'])) ? toNumber(raw['askPrice']) : undefined,
      change24h: Number.isFinite(toNumber(raw['priceChange'])) ? toNumber(raw['priceChange']) : undefined,
      changePct24h: Number.isFinite(toNumber(raw['priceChangePercent']))
        ? toNumber(raw['priceChangePercent'])
        : undefined,
      high24h: Number.isFinite(toNumber(raw['highPrice'])) ? toNumber(raw['highPrice']) : undefined,
      low24h: Number.isFinite(toNumber(raw['lowPrice'])) ? toNumber(raw['lowPrice']) : undefined,
      volume24h: Number.isFinite(toNumber(raw['volume'])) ? toNumber(raw['volume']) : undefined,
      timestamp: Number.isFinite(closeTime) ? closeTime : Date.now(),
      provider: PROVIDER,
    };
  }

  async getBars(symbol: SymbolId, tf: Timeframe, range: BarsRange = {}): Promise<Bar[]> {
    const pair = this.providerSymbol(symbol);
    const limit = Math.min(Math.max(range.limit ?? 500, 1), 1000);
    const params = new URLSearchParams({
      symbol: pair,
      interval: INTERVAL[tf],
      limit: String(limit),
    });
    if (range.start !== undefined) params.set('startTime', String(Math.floor(range.start)));
    if (range.end !== undefined) params.set('endTime', String(Math.floor(range.end)));

    const raw = await this.getJson(`/klines?${params.toString()}`);
    if (!Array.isArray(raw)) throw new MarketDataError('Unexpected Binance klines payload.', PROVIDER);

    const bars: Bar[] = [];
    for (const row of raw) {
      // Kline row: [openTime, open, high, low, close, volume, closeTime, ...]
      if (!Array.isArray(row) || row.length < 6) continue;
      const bar: Bar = {
        t: toNumber(row[0]),
        o: toNumber(row[1]),
        h: toNumber(row[2]),
        l: toNumber(row[3]),
        c: toNumber(row[4]),
        v: toNumber(row[5]),
      };
      if ([bar.t, bar.o, bar.h, bar.l, bar.c, bar.v].every(Number.isFinite)) bars.push(bar);
    }
    return bars;
  }

  async searchSymbols(query: string): Promise<SymbolInfo[]> {
    // Catalogue search only — the starter set is fixed (SPEC.md §3) and
    // /exchangeInfo is a multi-MB payload not worth pulling per keystroke.
    return searchCatalogue(query).filter((s) => s.providerSymbols.binance !== undefined);
  }

  async getSessionState(_symbol: SymbolId): Promise<SessionState> {
    // Crypto trades 24/7 (SPEC.md §3).
    return 'open';
  }
}
