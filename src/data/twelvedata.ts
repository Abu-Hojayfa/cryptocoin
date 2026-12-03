/**
 * Twelve Data provider — FX and metals (SPEC.md §4).
 *
 * ⚠️ LICENCE WARNING: Twelve Data's free Basic tier (~8 credits/min,
 * 800/day) is licensed for evaluation / non-display use only. Do NOT ship
 * a public demo displaying free-tier data without re-checking the current
 * terms. This provider exists for development against the real API shape.
 *
 * SKELETON with real request/response plumbing for:
 *   GET /time_series?symbol=EUR/USD&interval=1h&apikey=…
 *   GET /quote?symbol=EUR/USD&apikey=…
 *
 * The API key is REQUIRED and user-supplied (constructor arg, from
 * Settings / EAS secrets) — never hardcoded. Without it every data call
 * throws NotConfiguredError. Note the key travels as a query parameter
 * (Twelve Data's design), so it must never be written to logs.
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

const PROVIDER = 'twelvedata' as const;
const DEFAULT_BASE_URL = 'https://api.twelvedata.com';

const INTERVAL: Record<Timeframe, string> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '1h',
  '4h': '4h',
  '1d': '1day',
  '1w': '1week',
};

type FetchFn = typeof fetch;

export interface TwelveDataProviderOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchFn?: FetchFn;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export class TwelveDataProvider implements MarketDataProvider {
  readonly id = PROVIDER;
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;

  constructor(options: TwelveDataProviderOptions = {}) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
  }

  get isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private requireKey(): string {
    if (!this.apiKey) {
      throw new NotConfiguredError(PROVIDER, 'no Twelve Data API key was supplied.');
    }
    return this.apiKey;
  }

  private vendorSymbol(symbol: SymbolId): string {
    const info = getSymbol(symbol);
    const mapped = info?.providerSymbols.twelvedata;
    if (!info || !mapped) throw new UnknownSymbolError(symbol, PROVIDER);
    return mapped;
  }

  async getQuote(symbol: SymbolId): Promise<Quote> {
    const vendor = this.vendorSymbol(symbol);
    const params = new URLSearchParams({ symbol: vendor });
    const raw = await this.getJson('/quote', params);
    const price = num(raw['close']);
    if (price === undefined) throw new MarketDataError('Twelve Data quote had no close price.', PROVIDER);
    const ts = num(raw['timestamp']);
    return {
      symbol,
      price,
      change24h: num(raw['change']),
      changePct24h: num(raw['percent_change']),
      high24h: num(raw['high']),
      low24h: num(raw['low']),
      volume24h: num(raw['volume']),
      timestamp: ts !== undefined ? ts * 1000 : Date.now(),
      provider: PROVIDER,
    };
  }

  async getBars(symbol: SymbolId, tf: Timeframe, range: BarsRange = {}): Promise<Bar[]> {
    const vendor = this.vendorSymbol(symbol);
    const params = new URLSearchParams({
      symbol: vendor,
      interval: INTERVAL[tf],
      outputsize: String(Math.min(Math.max(range.limit ?? 500, 1), 5000)),
      format: 'JSON',
    });
    if (range.start !== undefined) params.set('start_date', new Date(range.start).toISOString());
    if (range.end !== undefined) params.set('end_date', new Date(range.end).toISOString());

    const raw = await this.getJson('/time_series', params);
    const values = raw['values'];
    if (!Array.isArray(values)) {
      throw new MarketDataError('Unexpected Twelve Data time_series payload.', PROVIDER);
    }
    const bars: Bar[] = [];
    for (const row of values) {
      if (!isRecord(row)) continue;
      // Twelve Data returns rows newest-first with naive "YYYY-MM-DD HH:mm:ss"
      // datetimes (exchange-local/UTC depending on symbol) — parsed as UTC here,
      // which is an approximation to revisit when real FX data is wired in.
      const dt = typeof row['datetime'] === 'string' ? Date.parse(row['datetime'].replace(' ', 'T') + 'Z') : NaN;
      const o = num(row['open']);
      const h = num(row['high']);
      const l = num(row['low']);
      const c = num(row['close']);
      const v = num(row['volume']) ?? 0; // FX spot has no real volume; tick volume or 0.
      if (!Number.isFinite(dt) || o === undefined || h === undefined || l === undefined || c === undefined) continue;
      bars.push({ t: dt, o, h, l, c, v });
    }
    bars.sort((a, b) => a.t - b.t);
    return bars;
  }

  async searchSymbols(query: string): Promise<SymbolInfo[]> {
    return searchCatalogue(query).filter((s) => s.providerSymbols.twelvedata !== undefined);
  }

  async getSessionState(symbol: SymbolId): Promise<SessionState> {
    const info = getSymbol(symbol);
    if (!info || info.providerSymbols.twelvedata === undefined) {
      throw new UnknownSymbolError(symbol, PROVIDER);
    }
    // APPROXIMATION: FX/metals trade ~24/5 — closed Saturday and Sunday (UTC).
    // Real FX opens Sunday ~21:00 UTC and closes Friday ~22:00 UTC; the
    // registry helper in data/index.ts is what the UI should use.
    const day = new Date().getUTCDay();
    return day === 0 || day === 6 ? 'closed' : 'open';
  }

  /**
   * Shared request helper (endpoints live at /quote, /time_series, …).
   * The API key goes in the query string (Twelve Data's design) — error
   * messages therefore never include the request URL.
   * Twelve Data also reports many errors as HTTP 200 with
   * {status:"error", code, message}; those are normalised here.
   */
  private async getJson(path: string, params: URLSearchParams): Promise<Record<string, unknown>> {
    const key = this.requireKey();
    params.set('apikey', key);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}?${params.toString()}`);
    } catch (err) {
      throw new MarketDataError(
        `Network error calling Twelve Data: ${err instanceof Error ? err.message : String(err)}`,
        PROVIDER,
      );
    }
    if (res.status === 429) throw new RateLimitError(PROVIDER);
    if (!res.ok) throw new ProviderHttpError(PROVIDER, res.status);
    const raw = (await res.json()) as unknown;
    if (!isRecord(raw)) throw new MarketDataError('Unexpected Twelve Data payload.', PROVIDER);
    if (raw['status'] === 'error') {
      const code = num(raw['code']);
      const message = typeof raw['message'] === 'string' ? raw['message'] : 'unknown error';
      if (code === 429) throw new RateLimitError(PROVIDER);
      throw new ProviderHttpError(PROVIDER, code ?? 400, message);
    }
    return raw;
  }
}
