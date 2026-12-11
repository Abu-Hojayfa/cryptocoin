# MarketLab — multi-asset paper-trading terminal

![Expo SDK 58](https://img.shields.io/badge/Expo-SDK%2058-000020?logo=expo)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tests](https://img.shields.io/badge/tests-44%20passing-brightgreen)
![Paper trading only](https://img.shields.io/badge/paper%20trading-only-purple)

**Crypto, FX, NASDAQ stocks, metals and indices — one paper account,
a TradingView-style chart, honest backtesting, and a journal that keeps
you accountable.**

> **Paper trading only: no real funds, no broker execution, not
> financial advice.** MarketLab is a practice and analysis tool.

## The story

MarketLab began in 2021 as **CryptoCoin**, a static Expo demo with
hardcoded prices and four "Coming Soon" tabs. In 2026 it was rebuilt
from scratch — same repo, same purple — into a real multi-asset
paper-trading terminal: live data, a custom Skia chart, a tested
trading engine, and backtests that refuse to flatter you. The full
specification that drove the rebuild is in [SPEC.md](SPEC.md), and the
2021 original is preserved in this repo's git history.

## Features

### Markets & data
- **27 symbols** across crypto, FX, metals, NASDAQ stocks and indices,
  each with correct price precision and market-session state.
- **Live data, never faked** — Binance public data for crypto (no key
  needed), Alpaca for US stocks/indices and Twelve Data for FX/metals
  using *your own* keys, stored on-device only. Where no provider is
  configured, the app says so instead of inventing prices. Closed
  markets are labelled closed.
- **MTF Bias Board** — an EMA20/50 + RSI trend read across 15m / 1H /
  4H / 1D for every watchlist symbol, with an overall bias per symbol.

### Chart
- **Custom Skia renderer** — candles, volume, EMA, Bollinger Bands,
  VWAP, an RSI pane, crosshair with full OHLC readout, 1m–1W
  timeframes, drag-to-scroll history and zoom.
- **Per-part candle colours** (body / border / wick, per direction),
  TradingView-style, generated from the active theme with per-part
  overrides in Settings.
- **Six drawing tools** — trendline, zone, horizontal line, Fibonacci
  retracement, position tool, text notes — **anchored to time + price**,
  so they stay glued to their candles across timeframe switches and
  market gaps. Magnet snapping to candle O/H/L/C, undo/redo.
- **Trade from the chart** — place the position tool (entry / stop /
  target zones), tap Execute, and the paper trade opens risk-sized at
  exactly those levels. If the market has moved from your drawn entry,
  it warns you first.

### Paper trading
- **Sized by risk, always** — every trade requires a stop-loss; size is
  derived from your risk % and the stop distance. No stop, no trade.
- **Proper stop mechanics** — SL/TP as an OCO pair, trailing stops,
  break-even moves, partial take-profits, time stops.
- **Costs always on** — spread and commission are charged on every
  trade, per asset class. There is no "frictionless" mode.
- **Daily-loss lockout** — hit your daily limit and new trades lock
  until tomorrow. Closing is always allowed.
- Stops resolve on **closed bars only**, in order — a stop touched
  while the app was backgrounded still fires, and the still-forming
  candle never decides your fate early.

### Backtesting & replay
- **No lookahead, by construction** — strategies receive only past
  candles; the Donchian breakout channel strictly excludes the current
  bar. When a stop and target fall inside the same candle, the **stop
  resolves first** and the trade is flagged ambiguous.
- Three starter strategies — MA crossover, RSI mean-reversion, and
  Donchian range-breakout (20/10) — all with percentage stops computed
  from each entry's own close, risk sizing, and full reports (profit
  factor, max drawdown, expectancy in R, per-trade Sharpe).
- **Replay mode** — step through real history one bar at a time with
  the future hidden, trade it with the same engine and costs, and get
  scored against buy & hold over the identical window.

### Journal & alerts
- **Automatic journal** — closed trades arrive with an optional chart
  screenshot captured at close, setup / emotion / mistake tags, notes,
  and win-rate analytics by setup and session.
- **Price alerts** — one-shot Above/Below alerts, persisted across
  restarts, watched against live bars and quotes, delivered as local
  notifications.

### Themes
- **One seed colour generates the whole palette** — UI and chart
  together — across five presets: Governor Purple, Midnight Terminal,
  Emerald, Ocean, and Paper Light.

## Run it

```bash
npm install
npx expo start        # open in Expo Go or a dev build (SDK 58)
```

Optional keys (Settings screen, stored on-device only): Alpaca paper
key/secret for stocks and indices, Twelve Data key for FX/metals.
Note: Twelve Data's free tier is licensed for evaluation use — see
SPEC.md §4 before any public demo.

Build an installable Android APK with EAS:

```bash
npx eas build --profile preview --platform android
```

## Verify it

```bash
npm run typecheck     # tsc --noEmit, strict + noUncheckedIndexedAccess
npm test              # jest — 44 tests: engines, indicators, bias, breakout
npx expo export --platform android   # bundle check
```

The engines are pure TypeScript with hand-computed test fixtures
(sizing, R-multiples, stop-first intrabar resolution, breakout entry
bars), so the numbers above are checked, not hoped for.

## Architecture

| Path | What lives there |
| --- | --- |
| `app/` | expo-router screens — Markets, Chart & Trade, Portfolio, Backtest, Journal, Settings, Bias Board, Replay |
| `src/core/` | Shared types and the symbol catalogue (precisions, sessions, provider mappings) |
| `src/data/` | One provider interface; Binance / CoinGecko / Alpaca / Twelve Data behind it |
| `src/engine/` | Pure, tested paper-trading, backtest, journal and bias engines |
| `src/chart/` | Skia chart renderer and magnet snapping |
| `src/theme/` | Shade-generated theme system (`shades.ts`) |
| `src/store/` | Zustand store, persisted on-device (account, journal, drawings, alerts) |

## Known limits

- Price alerts are checked while the app is open — there is no server,
  so there is no background push when it is closed.
- Walk-forward backtest validation is not built; treat single-run
  backtest results accordingly.
- FX session/DST handling is approximate and labelled as such in-app.
- Stocks, FX and metals need your own provider keys; crypto works
  out of the box.

---

*Built as a portfolio project by [Abu Hojayfa](https://github.com/Abu-Hojayfa).
Companion to the Multi-Agent Trading Desk: that one trades
automatically, this one is where a human practises.*
