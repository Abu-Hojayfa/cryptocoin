/**
 * Provider registry + session-state helper (SPEC.md §4).
 *
 * Screens get a provider from here — never by constructing one directly —
 * so swapping a vendor later touches this file only.
 *
 * Routing:
 *   crypto        -> Binance (public, no key); CoinGecko is the fallback
 *   stock, index  -> Alpaca (user-supplied keys; QQQ is the index proxy)
 *   fx, metal     -> Twelve Data (user-supplied key; see licence warning
 *                    in twelvedata.ts before any public use)
 */

import { getSymbol } from '../core/symbols';
import { UnknownSymbolError } from '../core/types';
import type {
  AssetClass,
  MarketDataProvider,
  SessionState,
  SymbolId,
} from '../core/types';
import { AlpacaProvider } from './alpaca';
import { BinanceProvider } from './binance';
import { CoinGeckoProvider } from './coingecko';
import { TwelveDataProvider } from './twelvedata';

export { AlpacaProvider } from './alpaca';
export { BinanceProvider } from './binance';
export { CoinGeckoProvider } from './coingecko';
export { TwelveDataProvider } from './twelvedata';

export interface ProviderConfig {
  /** User-supplied keys (Settings / EAS secrets). Never hardcode real keys. */
  alpaca?: { keyId?: string; secretKey?: string };
  twelvedata?: { apiKey?: string };
  coingecko?: { apiKey?: string };
}

export interface Providers {
  binance: BinanceProvider;
  coingecko: CoinGeckoProvider;
  alpaca: AlpacaProvider;
  twelvedata: TwelveDataProvider;
  byAssetClass: Record<AssetClass, MarketDataProvider>;
}

export function createProviders(config: ProviderConfig = {}): Providers {
  const binance = new BinanceProvider();
  const coingecko = new CoinGeckoProvider({ apiKey: config.coingecko?.apiKey });
  const alpaca = new AlpacaProvider({
    keyId: config.alpaca?.keyId,
    secretKey: config.alpaca?.secretKey,
  });
  const twelvedata = new TwelveDataProvider({ apiKey: config.twelvedata?.apiKey });

  return {
    binance,
    coingecko,
    alpaca,
    twelvedata,
    byAssetClass: {
      crypto: binance,
      stock: alpaca,
      index: alpaca,
      fx: twelvedata,
      metal: twelvedata,
    },
  };
}

/** Default shared registry (keyless providers work; keyed ones throw NotConfiguredError until configured). */
export const providers: Providers = createProviders();

export function getProvider(assetClass: AssetClass, config?: ProviderConfig): MarketDataProvider {
  if (config) return createProviders(config).byAssetClass[assetClass];
  return providers.byAssetClass[assetClass];
}

export function getProviderForSymbol(symbol: SymbolId, config?: ProviderConfig): MarketDataProvider {
  const info = getSymbol(symbol);
  if (!info) throw new UnknownSymbolError(symbol);
  return getProvider(info.assetClass, config);
}

/* ------------------------------------------------------------------ */
/* Session state                                                       */
/* ------------------------------------------------------------------ */

/**
 * Session state for a catalogue symbol at a point in time.
 *
 * APPROXIMATIONS — read before trusting:
 * - Crypto: always open (24/7). Exact.
 * - FX / metals: closed on Saturday and Sunday (UTC). The real FX week
 *   runs Sunday ~21:00 UTC to Friday ~22:00 UTC, so late-Sunday and
 *   late-Friday states can be wrong by a few hours.
 * - US equities / indices: Mon–Fri, 14:30–21:00 UTC. The real session is
 *   09:30–16:00 America/New_York, so during US daylight saving the UTC
 *   window shifts by an hour (13:30–20:00 UTC), and exchange holidays
 *   are ignored entirely.
 *
 * Good enough for an honest "market closed" badge in v2 (SPEC.md §3);
 * replace with a real exchange calendar before relying on it for
 * anything order-critical.
 */
export function getSessionState(symbol: SymbolId, at: Date = new Date()): SessionState {
  const info = getSymbol(symbol);
  if (!info) throw new UnknownSymbolError(symbol);

  switch (info.session) {
    case 'always':
      return 'open';
    case 'fx-week': {
      const day = at.getUTCDay(); // 0 = Sunday, 6 = Saturday
      return day === 0 || day === 6 ? 'closed' : 'open';
    }
    case 'us-equities': {
      const day = at.getUTCDay();
      if (day === 0 || day === 6) return 'closed';
      const minutes = at.getUTCHours() * 60 + at.getUTCMinutes();
      return minutes >= 14 * 60 + 30 && minutes < 21 * 60 ? 'open' : 'closed';
    }
    default: {
      // Unreachable for catalogue symbols (SessionType is a closed union);
      // fail closed rather than claim a market is open.
      return 'closed';
    }
  }
}

/** Convenience boolean wrapper over getSessionState. */
export function isMarketOpen(symbol: SymbolId, at: Date = new Date()): boolean {
  return getSessionState(symbol, at) === 'open';
}
