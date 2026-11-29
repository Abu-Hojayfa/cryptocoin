# CryptoCoin Rebuild — Full Specification

> **Status:** Approved plan, not yet built. Written 2026-11-30.
> **Repo:** Abu-Hojayfa/cryptocoin (v1: Aug 2021, Expo SDK 42, static data)
> **Working title for v2:** TBD — candidates: PaperDesk, OmniDesk, MarketLab.
> The repo and git history are kept; the app is rebranded. Tag v1 as `v1-2021` before any rebuild work starts.

---

## 1. Vision

Turn a 2021 static crypto UI into a **multi-asset paper-trading terminal**:
live markets, a TradingView-style chart built in-house, drawing tools,
honest backtesting with proper stops and costs, and a trade journal with
auto-captured chart screenshots.

**Portfolio positioning:** the manual / charting / backtesting companion to
the Multi-Agent Trading Desk (which is automated / agent-driven). The two
projects strengthen each other; they do not overlap.

**Honesty rules (non-negotiable):**

- Paper trading only. No real money, no broker execution, no "buy crypto" flows.
- No fake data presented as live. Closed markets say "market closed".
- A backtest without costs, or that peeks at future candles, is a bug.
- Not financial advice — stated in-app and in the README.

## 2. Scope

### In scope (v2)

- Asset classes: **Crypto, FX, US stocks / NASDAQ, Metals (gold, silver),
  major indices (US100/NAS100, US500)**
- Live quotes + OHLC history, multiple timeframes
- Custom candlestick chart with indicators and drawing tools
- Paper trading with SL/TP, trailing stops, risk-based sizing, daily-loss lockout
- Bar-by-bar backtesting + replay/practice mode
- Trade journal with notes, tags, and optional auto-screenshots
- Watchlist, price alerts, multi-timeframe bias board
- Theme system generated from colour shades; app and chart share tokens

### Out of scope (v2)

- Real-money trading or broker integration
- Options, futures order books, Level 2 data
- A Pine Script clone or any scripting language
- Social features, accounts, cloud sync (all data is on-device in v2)
- iOS App Store / Play Store release (EAS APK + web demo is enough for portfolio)

## 3. Asset classes, symbols, sessions

Initial symbol set (expandable via config, not code):

| Class    | Symbols (starter set)                                             |
|----------|-------------------------------------------------------------------|
| Crypto   | BTC, ETH, SOL, XRP, LTC, DOGE, ADA (+ top-50 list from provider)  |
| FX       | EUR/USD, GBP/USD, USD/JPY, AUD/USD, USD/CAD, EUR/GBP              |
| Metals   | XAU/USD (gold), XAG/USD (silver)                                  |
| Stocks   | AAPL, MSFT, NVDA, AMZN, META, GOOGL, TSLA, AMD, NFLX              |
| Indices  | US100 (Nasdaq-100), US500 (S&P 500), QQQ as tradable proxy        |

Sessions must be modelled per class: crypto 24/7, FX 24/5, US equities
exchange hours (with pre/post shown as closed in v2). The UI shows session
state and a session clock (Asia / London / New York) on the Markets screen.

Timeframes: `1m, 5m, 15m, 30m, 1H, 4H, 1D, 1W`. Switching timeframe
refetches or resamples, preserves drawings and indicators, and keeps the
same timestamp centred where possible.

## 4. Data layer

One provider interface; a different source behind it per asset class.
No screen ever calls a provider directly.

```ts
interface MarketDataProvider {
  getQuote(symbol: SymbolId): Promise<Quote>;
  getBars(symbol: SymbolId, tf: Timeframe, range: Range): Promise<Bar[]>;
  searchSymbols(query: string): Promise<SymbolInfo[]>;
  getSessionState(symbol: SymbolId): Promise<'open' | 'closed'>;
}
// Bar = { t: number; o: number; h: number; l: number; c: number; v: number }
```

| Need              | Provider plan                                                     |
|-------------------|-------------------------------------------------------------------|
| Crypto live + history | Binance public API / CoinGecko (free, no/low key friction)    |
| US stocks         | Alpaca Market Data, free paper account, IEX feed; bars 1m–1D      |
| FX + metals       | Twelve Data for development. **Warning:** free Basic tier is ~8 credits/min, 800/day and its licence is evaluation / non-display — do NOT ship a public demo on the free tier without re-checking terms. Fallback: OANDA demo, or cached Dukascopy history for backtests + delayed quotes for display. |
| Backtest history  | Downloaded once and cached on-device / in-repo fixtures. Dukascopy (FX/metals), Binance (crypto), Alpaca (stocks). Backtests never hit a live rate limit. |

Rules:

- TanStack Query for caching, stale times per timeframe, retry with backoff.
- Every provider response is normalised to the `Bar`/`Quote` shapes above.
- Rate-limit (429) = show last cached data with a "delayed" badge, never a crash.
- API keys: never in the repo. EAS secrets for builds; a Settings field for
  a user-supplied key where a provider requires one.
- Offline: last bars are persisted; the app opens and charts from cache.

## 5. Tech stack

Aligned with AgriVision so existing knowledge transfers:

- Expo (current SDK at build time), **TypeScript (strict)**, expo-router
- **Skia** (`@shopify/react-native-skia`) for the chart engine + Reanimated /
  Gesture Handler for interaction
- TanStack Query (server data), Zustand (app state), AsyncStorage / MMKV
  (persistence), `react-native-view-shot` (screenshots)
- ESLint + Prettier, Jest for engine maths, GitHub Actions (tsc / lint / test)
- EAS Build for the Android APK linked from the README

**Why not TradingView's libraries:** Advanced Charts (the one with the
drawing tools) is not licensed for personal/hobby projects. Lightweight
Charts is open-source but has no drawing tools, indicators, or trading UI —
those would be built by hand anyway. Building the chart in Skia is more
work and a far stronger portfolio claim.

## 6. Screens & navigation

Bottom tabs (all real — no "Coming Soon" tabs, that was v1's worst sin):

1. **Markets** — multi-asset lists by class, search, session clock,
   watchlist stars, MTF bias mini-board
2. **Chart / Trade** — full chart, timeframe switcher, indicators,
   drawing toolbar, trade ticket (also reachable from any symbol)
3. **Portfolio** — paper account: balance, equity curve, open positions
   (live P/L), closed history, risk settings
4. **Backtest** — strategy setup, replay controls, results report
5. **Journal** — entries, screenshots, notes, analytics
6. **Settings** (tab or header route) — themes, display currency
   (USD/EUR/BDT display-only conversion), screenshot preferences,
   data/API keys, reset paper account

## 7. Chart engine

- Candles (solid/hollow), line, area; volume pane; last-price line and label
- Crosshair with OHLC readout; pinch zoom, pan, double-tap reset
- 60 fps target on a mid-range Android phone with 500+ candles visible
- Indicators (v2 set): EMA 20/50/200, SMA, VWAP, RSI, MACD, Bollinger Bands,
  ATR. Computed locally from bars, unit-tested against known fixtures.
- **Chart settings panel, modelled on TradingView's** (Settings → Symbol /
  Status line / Scales and lines / Canvas / Trading / Alerts / Events):
  under Symbol → Candles, **body, border and wick each get their own
  up and down colour**, with show/hide toggles per part and a
  "color bars based on previous close" toggle; plus price **Precision**
  and chart **Timezone** settings. Colours default from the active theme
  (body = ramp 500, border/wick = ramp 600); any user override is
  persisted and wins over the theme. The panel's **Template** menu is
  our theme preset list (§10). Implemented in `src/theme/shades.ts`
  as `CandleColors` / `ChartAppearance`.

### Drawing tools

Tools: trend line, horizontal line, ray, rectangle (supply/demand zone),
Fibonacci retracement, long/short position tool (entry/SL/TP with live
risk:reward), text label, measure tool, eraser.

**Data model — anchored to time + price, never screen pixels:**

```ts
interface Drawing {
  id: string;
  symbol: SymbolId;
  type: 'trend' | 'hline' | 'ray' | 'rect' | 'fib' | 'position' | 'text' | 'measure';
  points: { t: number; price: number }[];
  color: string; lineWidth: number; dashed?: boolean;
  text?: string; locked?: boolean; hidden?: boolean;
  createdAt: number;
}
```

- Drawings persist per symbol across timeframe switches, restarts, themes.
- Magnet snapping to candle O/H/L/C (toggleable), undo/redo stack,
  lock / hide-all / delete-all, duplicate.
- The position tool is executable: set entry/SL/TP by dragging, then
  "Execute paper trade" creates the order with exactly those levels.

### Chart themes

See §10. Chart grid, background, candle colours, crosshair, and drawing
default colours all come from the active theme tokens — zero hardcoded
colours in chart code.

## 8. Paper trading engine

- Starting balance: $10,000 paper USD (resettable).
- Order types: market, limit, stop. Every position carries SL and TP as
  an OCO pair (one cancels the other).
- Stops: fixed SL/TP, **trailing stop**, move-to-break-even at a set R,
  time stop (close after N bars). Partial take-profit (e.g. 50% at 1R).
- **Risk-based sizing (default flow):** user sets risk % (0.5 / 1 / 2%),
  stop distance comes from the chart position tool, size is calculated.
  Manual size entry remains available.
- Per-class conventions: FX lots/pips, metals $/oz, stocks shares,
  crypto fractional. Spread is charged on entry; commission model per class
  is config, shown in the trade confirmation.
- **Daily loss lockout:** user sets max daily loss (% or $). When hit,
  opening new trades is locked until the next session day. Closing is
  always allowed. This is a headline feature — surface it in the README.
- All engine maths (sizing, P/L, R-multiple) is pure functions + Jest tests.

## 9. Backtesting engine

Bar-by-bar simulation. The strategy and the UI only ever see candles
up to the current bar — **no lookahead, enforced by the API design**
(the engine hands over a sliced array, never the full series).

- Inputs: symbol, timeframe, date range, strategy + parameters,
  starting balance, risk %, cost model.
- **Intrabar rule:** if SL and TP both fall inside one candle, the engine
  assumes the **worse** outcome first (stop first), unless a lower
  timeframe dataset is loaded, in which case it resolves on that.
  The report states which rule was used.
- Costs: spread + slippage + commission per asset class, applied always.
  There is no "zero costs" toggle.
- Starter strategies: MA crossover, RSI mean-reversion, range breakout.
  Parameters editable; no custom code in v2.
- **Replay mode:** same engine, manual trading — play / pause / step /
  speed (1x–20x), future candles hidden, trade with the normal ticket.
- Report: equity curve, net P/L, profit factor, win rate, max drawdown,
  Sharpe, expectancy (R), average win/loss, trades list, monthly breakdown.
  Plus an overfitting warning when trade count < 30 or parameters were
  fitted to a single short range.
- Walk-forward (fit on period A, test on period B) is a stretch goal
  inside Phase 3, not a release blocker.

## 10. Theme system — everything from shades

- One seed colour per theme → an HSL shade ramp (50–950) generated in code.
- Tokens derived from the ramp: surfaces (bg, card, raised), borders,
  text (primary/secondary/faint), accent, up/down, warning, grid,
  candle up/down, crosshair, equity line. App UI **and** chart read the
  same token object.
- Presets:
  1. **Governor Purple** — v1's identity (#7F5DF0 family), kept on purpose
  2. **Midnight Terminal** — black + amber, matching the Trading Desk
  3. **Emerald** — dark green ramp
  4. **Ocean** — dark blue ramp
  5. **Paper Light** — light theme from the purple ramp
- Light / dark / system setting is independent of the colour preset.
- No hardcoded hex values outside `theme/` — enforced by a lint rule / grep in CI.

## 11. Journal & screenshots

Journal entry is auto-created for every paper and backtest trade:

```ts
interface JournalEntry {
  id: string; tradeId: string; symbol: SymbolId; timeframe: Timeframe;
  side: 'long' | 'short'; entry: number; exit?: number;
  sl?: number; tp?: number; size: number; pnl?: number; rMultiple?: number;
  setupTag?: string; emotionTag?: string; mistakeTag?: string;
  notes: string; screenshots: string[]; // file URIs in app storage
  source: 'live-paper' | 'backtest' | 'replay';
  openedAt: number; closedAt?: number;
}
```

- **Auto-screenshot (opt-in, off by default):** two toggles in Settings —
  "Capture chart on entry" and "Capture chart on exit". When on, the chart
  (with drawings, watermarked with symbol / timeframe / entry price) is
  captured via view-shot and attached to the entry. A manual camera button
  on the chart captures at any time.
- Screenshots are stored in app document storage, shown in History and
  Journal, and deleted with their entry (with a confirm).
- Notes: free text, setup tags (breakout, pullback, reversal, news, range),
  emotion tags, mistake tags. Editable after the trade closes.
- **Analytics:** win rate and expectancy by setup tag, by session
  (Asia/London/New York), by asset class, by symbol; R-distribution
  histogram; weekly review summary (trades, net R, best/worst setup).
- Export: journal to CSV. (PDF export is a stretch goal.)

## 12. Alerts, watchlist, bias board

- Watchlist: star any symbol; persisted; drives the Markets home list.
- Price alerts: above/below a price, per symbol; checked on app open and
  on quote refresh; local notification when triggered. (Background push
  is out of scope for v2 — say so in-app.)
- **MTF bias board:** for each watchlist symbol, trend direction
  (EMA/RSI based) on 15m / 1H / 4H / 1D in one grid — a confluence
  at-a-glance screen.

## 13. Non-functional requirements

- Cold start to interactive Markets screen < 2.5 s on mid-range Android.
- Every list/screen has loading (skeleton), error (with retry), and
  empty states. No spinners-only, no blank screens on provider failure.
- Numbers formatted with `Intl.NumberFormat`; prices use per-symbol
  precision (FX 5dp, JPY pairs 3dp, metals 2dp, crypto by magnitude).
- Accessibility: touch targets ≥ 44px, labels on icon buttons,
  chart has a text OHLC readout (it is not image-only information).

## 14. Testing & CI

- Jest: position sizing, P/L and R maths, indicator calculations,
  backtest engine (including the intrabar SL/TP rule and a
  no-lookahead regression test), drawing coordinate transforms.
- GitHub Actions on every push: `tsc --noEmit`, ESLint, Jest.
- Manual QA checklist in the README for chart gestures on a real device.

## 15. Build phases & acceptance criteria

### Phase 0 — Preserve & scaffold (0.5 day)
Tag `v1-2021`; new Expo + TS + expo-router scaffold on a `v2` branch;
theme token system with Governor Purple; CI green.
**Done when:** app boots to an empty Markets shell, CI passes.

### Phase 1 — Multi-asset live + paper trading (~4–5 days)
Provider layer (crypto + stocks first, FX/metals behind the same
interface), Markets, basic candle chart (no drawings yet), trade ticket
with SL/TP and risk sizing, Portfolio, persistence, daily-loss lockout.
**Done when:** a user can buy BTC and AAPL with paper money at live
prices, with stops, and see live P/L — all persisted across restarts.

### Phase 2 — Pro chart (~1 week)
Skia chart polish, all timeframes, indicators, full drawing toolset
with time/price anchoring, magnet, undo/redo, all 5 theme presets,
trade-from-chart via the position tool, MTF bias board.
**Done when:** draw a trendline and a zone on 15m, switch to 1H and 1D —
drawings are in the right place; switch theme — app and chart recolour together.

### Phase 3 — Backtesting + replay (~4–5 days)
Historical data pipeline + cache, engine with costs and the intrabar
rule, 3 starter strategies, replay mode, full report screen.
**Done when:** a backtest report's numbers match a hand-checked fixture
dataset trade-for-trade, and the no-lookahead test passes.

### Phase 4 — Journal, screenshots, alerts, packaging (~3 days)
Journal + analytics, auto/manual screenshots, watchlist alerts,
Settings completeness, EAS APK, README rewrite with screenshots and a
demo clip, portfolio site copy update.
**Done when:** closing a trade with auto-screenshot on produces a journal
entry with the chart image attached; the APK installs from the README link.

**Total estimate:** ~3–4 weeks part-time. Post-midterms project
(midterms: 5–12 Dec 2026).

## 16. Risks & open decisions

| # | Item | Decision needed |
|---|------|-----------------|
| 1 | App name (PaperDesk / OmniDesk / MarketLab / other) | Abu, before Phase 0 branding |
| 2 | FX/metals live data licence for a public demo | Re-check Twelve Data terms at build time; be ready to ship FX as delayed/cached |
| 3 | Chart scope creep (indicators/drawings list growing) | The §7 lists are frozen for v2; additions go to a v2.1 list |
| 4 | Overlap with Multi-Agent Trading Desk | Resolved by positioning (§1); keep agent/automation features out of this app |
| 5 | Provider rate limits on free tiers | Cache aggressively; backtests run on downloaded data only |

## 17. v1 — what was wrong (kept for the README story)

Expo SDK 42 / React 16 (dead stack, Expo Go link dead); all data static
in `constants/dummy.js` (same 9 transactions copy-pasted per coin);
4 of 5 tabs rendering a "Coming Soon" placeholder; timeframe buttons
that changed nothing; Trade button that only showed an alert;
`Assets/` vs `assets/` case mismatch breaking case-sensitive filesystems;
18 font files shipped but never loaded; no TypeScript, tests, or CI.
v2 exists because of this list — the rebuild story is part of the
portfolio value.
