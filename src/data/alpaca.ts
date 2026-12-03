/**
 * Alpaca Market Data provider — US stocks (and the QQQ index proxy).
 *
 * SKELETON with real request/response plumbing for the two calls v2 needs:
 *   GET /v2/stocks/{symbol}/bars?timeframe=1Hour&feed=iex
 *   GET /v2/stocks/{symbol}/quotes/latest?feed=iex
 *
 * Keys are REQUIRED and user-supplied (constructor args, from Settings /
 * EAS secrets). They are never hardcoded, logged, or bundled. Without
 * keys every data call throws NotConfiguredError. Free/paper accounts get
 * the IEX feed only — that is what this provider requests.
 */

import { getSymbol, searchCatalogue } from '../core/symbols';
import {
  MarketDataError,
  NotConfiguredError,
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

const PROVIDER = 'alpaca' as const;
const DEFAULT_BASE_URL = 'https://data.alpaca.markets';

const TIMEFRAME: Record<Timeframe, string> = {
  '1m': '1Min',
  '5m': '5Min',
  '15m': '15Min',
  '30m': '30Min',
  '1h': '1Hour',
  '4h': '4Hour',
  '1d': '1Day',
  '1w': '1Week',
};

type FetchFn = typeof fetch;

export interface AlpacaProviderOptions {
  keyId?: string;
  secretKey?: string;
  baseUrl?: string;
  /** Data feed. Free/paper accounts: 'iex' only. */
  feed?: 'iex' | 'sip';
  fetchFn?: FetchFn;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export class AlpacaProvider implements MarketDataProvider {
  readonly id = PROVIDER;
  private readonly keyId?: string;
  private readonly secretKey?: string;
  private readonly baseUrl: string;
  private readonly feed: 'iex' | 'sip';
  private readonly fetchFn: FetchFn;

  constructor(options: AlpacaProviderOptions = {}) {
    this.keyId = options.keyId;
    this.secretKey = options.secretKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.feed = options.feed ?? 'iex';
    this.fetchFn = options.fetchFn ?? fetch;
  }

  get isConfigured(): boolean {
    return Boolean(this.keyId && this.secretKey);
  }

  private requireKeys(): { keyId: string; secretKey: string } {
    if (!this.keyId || !this.secretKey) {
      throw new NotConfiguredError(PROVIDER, 'no Alpaca API key pair was supplied.');
    }
    return { keyId: this.keyId, secretKey: this.secretKey };
  }

  private ticker(symbol: SymbolId): string {
    const info = getSymbol(symbol);
    const mapped = info?.providerSymbols.alpaca;
    if (!info || !mapped) throw new UnknownSymbolError(symbol, PROVIDER);
    return mapped;
  }

  private async getJson(path: string): Promise<unknown> {
    const { keyId, secretKey } = this.requireKeys();
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        headers: {
          'APCA-API-KEY-ID': keyId,
          'APCA-API-SECRET-KEY': secretKey,
        },
      });
    } catch (err) {
      throw new MarketDataError(
        `Network error calling Alpaca: ${err instanceof Error ? err.message : String(err)}`,
        PROVIDER,
      );
    }
    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after');
      const seconds = retryAfter ? Number(retryAfter) : NaN;
      throw new RateLimitError(PROVIDER, Number.isFinite(seconds) ? seconds * 1000 : undefined);
    }
    if (!res.ok) throw new ProviderHttpError(PROVIDER, res.status);
    return (await res.json()) as unknown;
  }

  async getQuote(symbol: SymbolId): Promise<Quote> {
    const ticker = this.ticker(symbol);
    const raw = await this.getJson(
      `/v2/stocks/${encodeURIComponent(ticker)}/quotes/latest?feed=${this.feed}`,
    );
    if (!isRecord(raw) || !isRecord(raw['quote'])) {
      throw new MarketDataError('Unexpected Alpaca quote payload.', PROVIDER);
    }
    const q = raw['quote'];
    const bid = num(q['bp']);
    const ask = num(q['ap']);
    const mid = bid !== undefined && ask !== undefined ? (bid + ask) / 2 : (bid ?? ask);
    if (mid === undefined) throw new MarketDataError('Alpaca quote had no bid/ask.', PROVIDER);
    const t = typeof q['t'] === 'string' ? Date.parse(q['t']) : NaN;
    return {
      symbol,
      price: mid,
      bid,
      ask,
      timestamp: Number.isFinite(t) ? t : Date.now(),
      provider: PROVIDER,
    };
  }

  async getBars(symbol: SymbolId, tf: Timeframe, range: BarsRange = {}): Promise<Bar[]> {
    const ticker = this.ticker(symbol);
    const params = new URLSearchParams({
      timeframe: TIMEFRAME[tf],
      feed: this.feed,
      limit: String(Math.min(Math.max(range.limit ?? 500, 1), 10_000)),
      adjustment: 'split',
    });
    if (range.start !== undefined) params.set('start', new Date(range.start).toISOString());
    if (range.end !== undefined) params.set('end', new Date(range.end).toISOString());

    // NOTE (skeleton scope): a single page is fetched. Alpaca paginates
    // with `next_page_token` when a range exceeds the limit — following
    // pages is a Phase-1 completion item, not silently done here.
    const raw = await this.getJson(
      `/v2/stocks/${encodeURIComponent(ticker)}/bars?${params.toString()}`,
    );
    if (!isRecord(raw) || !Array.isArray(raw['bars'])) {
      throw new MarketDataError('Unexpected Alpaca bars payload.', PROVIDER);
    }
    const bars: Bar[] = [];
    for (const row of raw['bars']) {
      if (!isRecord(row)) continue;
      const t = typeof row['t'] === 'string' ? Date.parse(row['t']) : NaN;
      const o = num(row['o']);
      const h = num(row['h']);
      const l = num(row['l']);
      const c = num(row['c']);
      const v = num(row['v']);
      if (!Number.isFinite(t) || o === undefined || h === undefined || l === undefined || c === undefined || v === undefined) continue;
      bars.push({ t, o, h, l, c, v });
    }
    return bars;
  }

  async searchSymbols(query: string): Promise<SymbolInfo[]> {
    // Catalogue-only: Alpaca's /v2/assets list is large and key-gated;
    // the starter set (SPEC.md §3) is fixed config.
    return searchCatalogue(query).filter((s) => s.providerSymbols.alpaca !== undefined);
  }

  async getSessionState(symbol: SymbolId): Promise<SessionState> {
    const info = getSymbol(symbol);
    if (!info || info.providerSymbols.alpaca === undefined) throw new UnknownSymbolError(symbol, PROVIDER);
    // APPROXIMATION: regular US session Mon–Fri 14:30–21:00 UTC.
    // Ignores DST (real hours are 09:30–16:00 America/New_York), holidays,
    // and pre/post-market. The registry helper in data/index.ts is the
    // single source the UI should use; this mirrors it for interface completeness.
    const now = new Date();
    const day = now.getUTCDay();
    if (day === 0 || day === 6) return 'closed';
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    return minutes >= 14 * 60 + 30 && minutes < 21 * 60 ? 'open' : 'closed';
  }
}
