/**
 * Starter symbol catalogue (SPEC.md §3).
 *
 * Expandable via config, not code changes elsewhere: providers and screens
 * resolve everything (provider symbol, precision, session) from here.
 *
 * Precision (SPEC.md §13): FX 5dp, JPY pairs 3dp, metals 2dp,
 * stocks/indices 2dp, crypto per symbol (roughly by magnitude — see
 * `precisionForPrice` for the dynamic refinement the UI applies).
 */

import type { SymbolId, SymbolInfo } from './types';

export const SYMBOLS: readonly SymbolInfo[] = [
  /* ---------------- Crypto (Binance USDT pairs + CoinGecko ids) ---------------- */
  { id: 'BTC', name: 'Bitcoin', display: 'BTC', assetClass: 'crypto', precision: 2, session: 'always',
    providerSymbols: { binance: 'BTCUSDT', coingecko: 'bitcoin' } },
  { id: 'ETH', name: 'Ethereum', display: 'ETH', assetClass: 'crypto', precision: 2, session: 'always',
    providerSymbols: { binance: 'ETHUSDT', coingecko: 'ethereum' } },
  { id: 'SOL', name: 'Solana', display: 'SOL', assetClass: 'crypto', precision: 2, session: 'always',
    providerSymbols: { binance: 'SOLUSDT', coingecko: 'solana' } },
  { id: 'XRP', name: 'XRP', display: 'XRP', assetClass: 'crypto', precision: 4, session: 'always',
    providerSymbols: { binance: 'XRPUSDT', coingecko: 'ripple' } },
  { id: 'LTC', name: 'Litecoin', display: 'LTC', assetClass: 'crypto', precision: 2, session: 'always',
    providerSymbols: { binance: 'LTCUSDT', coingecko: 'litecoin' } },
  { id: 'DOGE', name: 'Dogecoin', display: 'DOGE', assetClass: 'crypto', precision: 5, session: 'always',
    providerSymbols: { binance: 'DOGEUSDT', coingecko: 'dogecoin' } },
  { id: 'ADA', name: 'Cardano', display: 'ADA', assetClass: 'crypto', precision: 4, session: 'always',
    providerSymbols: { binance: 'ADAUSDT', coingecko: 'cardano' } },

  /* ---------------- FX (Twelve Data "XXX/YYY" form) ---------------- */
  { id: 'EURUSD', name: 'Euro / US Dollar', display: 'EUR/USD', assetClass: 'fx', precision: 5, session: 'fx-week',
    providerSymbols: { twelvedata: 'EUR/USD' } },
  { id: 'GBPUSD', name: 'British Pound / US Dollar', display: 'GBP/USD', assetClass: 'fx', precision: 5, session: 'fx-week',
    providerSymbols: { twelvedata: 'GBP/USD' } },
  { id: 'USDJPY', name: 'US Dollar / Japanese Yen', display: 'USD/JPY', assetClass: 'fx', precision: 3, session: 'fx-week',
    providerSymbols: { twelvedata: 'USD/JPY' } },
  { id: 'AUDUSD', name: 'Australian Dollar / US Dollar', display: 'AUD/USD', assetClass: 'fx', precision: 5, session: 'fx-week',
    providerSymbols: { twelvedata: 'AUD/USD' } },
  { id: 'USDCAD', name: 'US Dollar / Canadian Dollar', display: 'USD/CAD', assetClass: 'fx', precision: 5, session: 'fx-week',
    providerSymbols: { twelvedata: 'USD/CAD' } },
  { id: 'EURGBP', name: 'Euro / British Pound', display: 'EUR/GBP', assetClass: 'fx', precision: 5, session: 'fx-week',
    providerSymbols: { twelvedata: 'EUR/GBP' } },

  /* ---------------- Metals ---------------- */
  { id: 'XAUUSD', name: 'Gold / US Dollar', display: 'XAU/USD', assetClass: 'metal', precision: 2, session: 'fx-week',
    providerSymbols: { twelvedata: 'XAU/USD' } },
  { id: 'XAGUSD', name: 'Silver / US Dollar', display: 'XAG/USD', assetClass: 'metal', precision: 2, session: 'fx-week',
    providerSymbols: { twelvedata: 'XAG/USD' } },

  /* ---------------- US stocks (Alpaca tickers) ---------------- */
  { id: 'AAPL', name: 'Apple Inc.', display: 'AAPL', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'AAPL', twelvedata: 'AAPL' } },
  { id: 'MSFT', name: 'Microsoft Corporation', display: 'MSFT', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'MSFT', twelvedata: 'MSFT' } },
  { id: 'NVDA', name: 'NVIDIA Corporation', display: 'NVDA', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'NVDA', twelvedata: 'NVDA' } },
  { id: 'AMZN', name: 'Amazon.com, Inc.', display: 'AMZN', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'AMZN', twelvedata: 'AMZN' } },
  { id: 'META', name: 'Meta Platforms, Inc.', display: 'META', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'META', twelvedata: 'META' } },
  { id: 'GOOGL', name: 'Alphabet Inc. (Class A)', display: 'GOOGL', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'GOOGL', twelvedata: 'GOOGL' } },
  { id: 'TSLA', name: 'Tesla, Inc.', display: 'TSLA', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'TSLA', twelvedata: 'TSLA' } },
  { id: 'AMD', name: 'Advanced Micro Devices, Inc.', display: 'AMD', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'AMD', twelvedata: 'AMD' } },
  { id: 'NFLX', name: 'Netflix, Inc.', display: 'NFLX', assetClass: 'stock', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'NFLX', twelvedata: 'NFLX' } },

  /* ---------------- Indices ----------------
   * US100 / US500 are index trackers, not directly tradable instruments.
   * Their Twelve Data CFD-style symbols vary by account/plan, so no
   * provider mapping is asserted for them yet — QQQ (the Nasdaq-100 ETF,
   * via Alpaca) is the tradable proxy in the starter set (SPEC.md §3). */
  { id: 'US100', name: 'Nasdaq-100 Index', display: 'US100', assetClass: 'index', precision: 2, session: 'us-equities',
    providerSymbols: {} },
  { id: 'US500', name: 'S&P 500 Index', display: 'US500', assetClass: 'index', precision: 2, session: 'us-equities',
    providerSymbols: {} },
  { id: 'QQQ', name: 'Invesco QQQ Trust (Nasdaq-100 ETF)', display: 'QQQ', assetClass: 'index', precision: 2, session: 'us-equities',
    providerSymbols: { alpaca: 'QQQ', twelvedata: 'QQQ' } },
];

const BY_ID: ReadonlyMap<SymbolId, SymbolInfo> = new Map(SYMBOLS.map((s) => [s.id, s]));

export function getSymbol(id: SymbolId): SymbolInfo | undefined {
  return BY_ID.get(id);
}

export function listSymbols(assetClass?: SymbolInfo['assetClass']): SymbolInfo[] {
  return assetClass ? SYMBOLS.filter((s) => s.assetClass === assetClass) : [...SYMBOLS];
}

/** Case-insensitive substring search over id, display label and name. */
export function searchCatalogue(query: string): SymbolInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SYMBOLS];
  return SYMBOLS.filter(
    (s) =>
      s.id.toLowerCase().includes(q) ||
      s.display.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q),
  );
}

/**
 * Display precision refined by price magnitude (SPEC.md §13: "crypto by
 * magnitude"). Non-crypto symbols always use their catalogue precision.
 */
export function precisionForPrice(info: SymbolInfo, price: number): number {
  if (info.assetClass !== 'crypto') return info.precision;
  if (!Number.isFinite(price) || price <= 0) return info.precision;
  if (price >= 100) return 2;
  if (price >= 1) return 3;
  if (price >= 0.01) return 5;
  return 8;
}
