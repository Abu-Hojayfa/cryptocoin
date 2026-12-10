/**
 * Shared core types for the CryptoCoin v2 data layer (SPEC.md §3, §4).
 *
 * Everything in the app speaks these shapes. Providers translate their
 * vendor payloads into them; screens and engines never see vendor types.
 */

export type SymbolId = string;

export type AssetClass = 'crypto' | 'fx' | 'stock' | 'metal' | 'index';

export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';

export type SessionState = 'open' | 'closed';

/** How a symbol's market session behaves. See SPEC.md §3. */
export type SessionType = 'always' | 'fx-week' | 'us-equities';

export type ProviderId = 'binance' | 'coingecko' | 'alpaca' | 'twelvedata';

/** One OHLCV candle. `t` is the bar open time, ms since Unix epoch (UTC). */
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** A normalised latest-price snapshot for one symbol. */
export interface Quote {
  symbol: SymbolId;
  /** Last traded / mid price, in the symbol's quote currency (USD-based for the starter set). */
  price: number;
  bid?: number;
  ask?: number;
  /** Absolute and percentage change over the trailing 24h, when the provider supplies them. */
  change24h?: number;
  changePct24h?: number;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  /** Quote time, ms since Unix epoch (UTC). */
  timestamp: number;
  provider: ProviderId;
}

export interface SymbolInfo {
  id: SymbolId;
  /** Human-readable name, e.g. "Bitcoin", "Euro / US Dollar", "Apple Inc." */
  name: string;
  /** Short display label, e.g. "BTC", "EUR/USD", "AAPL". */
  display: string;
  assetClass: AssetClass;
  /**
   * Vendor symbol per provider, e.g. { binance: "BTCUSDT", coingecko: "bitcoin" }.
   * A missing entry means that provider does not carry this symbol (in v2's config).
   */
  providerSymbols: Partial<Record<ProviderId, string>>;
  /**
   * Default number of decimal places for displaying this symbol's price
   * (SPEC.md §13). For crypto this is a per-symbol default; the UI may
   * refine it by price magnitude via `precisionForPrice` in symbols.ts.
   */
  precision: number;
  session: SessionType;
}

/** Optional time window / count for a bars request. All times are ms epoch (UTC). */
export interface BarsRange {
  start?: number;
  end?: number;
  /** Max number of bars to return, most-recent last. Providers may cap this. */
  limit?: number;
}

/**
 * The one provider interface (SPEC.md §4). No screen calls a provider
 * directly — callers go through the registry in `src/data/index.ts`.
 */
export interface MarketDataProvider {
  readonly id: ProviderId;
  getQuote(symbol: SymbolId): Promise<Quote>;
  getBars(symbol: SymbolId, tf: Timeframe, range?: BarsRange): Promise<Bar[]>;
  searchSymbols(query: string): Promise<SymbolInfo[]>;
  getSessionState(symbol: SymbolId): Promise<SessionState>;
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export class MarketDataError extends Error {
  readonly provider?: ProviderId;

  constructor(message: string, provider?: ProviderId) {
    super(message);
    this.name = 'MarketDataError';
    this.provider = provider;
  }
}

/** The caller asked for a symbol that is not in the catalogue, or the provider does not carry it. */
export class UnknownSymbolError extends MarketDataError {
  readonly symbol: SymbolId;

  constructor(symbol: SymbolId, provider?: ProviderId) {
    super(
      provider
        ? `Symbol "${symbol}" is not available from provider "${provider}".`
        : `Unknown symbol "${symbol}".`,
      provider,
    );
    this.name = 'UnknownSymbolError';
    this.symbol = symbol;
  }
}

/** A provider that needs API keys was used without them. Keys are user-supplied, never hardcoded. */
export class NotConfiguredError extends MarketDataError {
  constructor(provider: ProviderId, what: string) {
    super(
      `${provider} is not configured: ${what} Add your own API key(s) in Settings — keys are never bundled with the app.`,
      provider,
    );
    this.name = 'NotConfiguredError';
  }
}

/** HTTP 429 from a provider. `retryAfterMs` is set when the provider sends a Retry-After header. */
export class RateLimitError extends MarketDataError {
  readonly retryAfterMs?: number;

  constructor(provider: ProviderId, retryAfterMs?: number) {
    super(
      `Rate limited by ${provider}. Show cached/delayed data and retry with backoff (SPEC.md §4).`,
      provider,
    );
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

/** Any other non-2xx provider response. */
export class ProviderHttpError extends MarketDataError {
  readonly status: number;

  constructor(provider: ProviderId, status: number, detail?: string) {
    super(`${provider} request failed with HTTP ${status}${detail ? `: ${detail}` : ''}`, provider);
    this.name = 'ProviderHttpError';
    this.status = status;
  }
}
