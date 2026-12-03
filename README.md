# PaperDesk (CryptoCoin v2) — multi-asset paper-trading terminal

> **Alpha, in active development on the `v2` branch.** Working title
> "PaperDesk" — the final name is pending. **Paper trading only: no real
> funds, no broker execution, not financial advice.**
>
> This is the rebuild of the 2021 CryptoCoin app (see `main` branch /
> tag history). The full specification is in [SPEC.md](SPEC.md) at the
> repo root on `main`.

## What it is

A mobile paper-trading terminal for **crypto, FX, NASDAQ stocks, metals
and indices** with:

- **Live markets** — Binance public data for crypto (no key),
  Alpaca (your own paper keys) for US stocks/indices, Twelve Data for
  FX/metals. Where no provider is configured, the app says so — data is
  never faked.
- **A TradingView-style chart** — candles with per-part colours
  (body / border / wick, per direction), EMA overlays, volume, last-price
  line, 1m–1W timeframes, and **drawing tools anchored to time + price**
  (trendline, zone, horizontal line) that survive timeframe switches.
- **Paper trading with proper stops** — every trade is sized by risk %
  from its stop-loss; SL/TP form an OCO pair; trailing stop, break-even
  and partial take-profit are in the engine; spread + commission are
  always charged; a **daily-loss lockout** blocks new trades at your limit.
- **Honest backtesting** — bar-by-bar, no lookahead (strategies only see
  past candles), and when a stop and a target fall inside the same candle
  the **stop resolves first** and the trade is flagged ambiguous. Costs
  are always on. MA-crossover and RSI mean-reversion starters included.
- **A trade journal** — closed trades arrive automatically, with an
  optional chart screenshot captured at close, setup/emotion/mistake
  tags, notes, and win-rate analytics by setup and session.
- **Shade-generated themes** — one seed colour generates the whole app
  and chart palette (Governor Purple, Midnight Terminal, Emerald, Ocean,
  Paper Light), with TradingView-style per-part candle colour overrides.

## Run it

```bash
npm install
npx expo start        # then open in Expo Go / a dev build (SDK 58)
```

Optional keys (Settings tab, stored on-device only): Alpaca paper
key/secret for stocks, Twelve Data key for FX/metals. Note: Twelve
Data's free tier is licensed for evaluation use — see SPEC.md §4.

## Verify it

```bash
npm run typecheck     # tsc --noEmit, strict
npm test              # jest: paper/backtest engines + indicators (29 tests)
npx expo export --platform android   # bundle check
```

## Layout

- `app/` — expo-router screens (Markets, Chart & Trade, Portfolio,
  Backtest, Journal, Settings)
- `src/core/` — shared types + the symbol catalogue (precisions, sessions)
- `src/data/` — one provider interface, per-class providers behind it
- `src/engine/` — pure, tested paper-trading + backtest engines, journal
- `src/chart/` — candle chart renderer
- `src/theme/` — the shade theme system (`shades.ts`)
- `src/store/` — zustand store, persisted on-device

## Known alpha limits

- Chart renderer is SVG in this alpha; the Skia renderer is the Phase-2
  performance pass (same props/tokens).
- Range-breakout strategy, price alerts and the MTF bias board are
  spec'd (SPEC.md) but not built yet.
- FX session/DST handling is approximate and labelled as such in-app.
- The old v1 files still sit at the repo root on this branch from the
  2021 app; they are not part of the v2 build and will be removed when
  v2 is promoted to `main`.
