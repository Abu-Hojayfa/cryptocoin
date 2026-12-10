/**
 * Bar-by-bar backtesting engine (SPEC.md §9).
 *
 * No lookahead, by construction: on bar `i` the strategy callback
 * receives `bars.slice(0, i + 1)` — a copy that ends at the current bar.
 * It never sees the full series. Entries and strategy exits execute at
 * the current bar's CLOSE; stop-loss / take-profit / trailing / partial /
 * time-stop resolution happens inside the bar via the paper engine
 * (`processBar` in paper.ts), which applies the intrabar STOP-FIRST rule
 * when both SL and TP fall inside one candle and flags such legs
 * `ambiguous: true`. Costs (spread + commission) are applied on every
 * entry and exit — there is deliberately no zero-cost toggle; callers
 * must pass a cost model.
 *
 * Sharpe note: `summary.sharpe` is a PER-TRADE Sharpe — the mean divided
 * by the standard deviation of per-trade returns (trade P&L / equity at
 * that trade's entry). It is NOT annualised and must not be compared
 * with annualised Sharpe figures from other tools.
 */

import type { AssetClass, Bar, SymbolId } from '../core/types';
import { ema, rsi, sma } from '../indicators/indicators';
import {
  closePosition,
  createAccount,
  openPosition,
  processBar,
  sizeByRisk,
  unrealisedPnlNet,
  type ClosedLeg,
  type CostModel,
  type ExitReason,
  type PaperAccount,
  type Position,
  type Side,
} from './paper';

export interface EnterSpec {
  side: Side;
  /** Explicit size in units. If omitted and `stopLoss` is set, the size
   *  is derived from the config's risk % via `sizeByRisk`. If neither is
   *  available, `config.defaultSize` (default 1) is used. */
  size?: number;
  stopLoss?: number;
  takeProfit?: number;
  trailingStopDistance?: number;
  breakEvenAtR?: number;
  partialTakeProfit?: { fraction: number; atR: number };
  maxBars?: number;
}

export interface StrategyDecision {
  enter?: EnterSpec;
  exit?: boolean;
}

export interface StrategyContext {
  /** Bars up to and including the current bar — never beyond it. */
  bars: Bar[];
  index: number;
  /** The open position, if any (its stop may have moved). */
  position: Position | null;
  /** Cash + net unrealised P&L at the current bar's close. */
  equity: number;
  cash: number;
}

export type StrategyCallback = (ctx: StrategyContext) => StrategyDecision | null;

export interface BacktestConfig {
  symbol: SymbolId;
  assetClass: AssetClass;
  startingBalance?: number;
  /** Risk % per trade used when an entry supplies a stop but no size. */
  riskPct?: number;
  costModel: CostModel;
  pointValue?: number;
  defaultSize?: number;
}

export interface BacktestTrade {
  id: string;
  positionId: string;
  symbol: SymbolId;
  assetClass: AssetClass;
  side: Side;
  entryTime: number;
  exitTime: number;
  /** Effective fill prices (after spread). */
  entryPrice: number;
  exitPrice: number;
  size: number;
  /** Net P&L after all commissions for this leg. */
  pnl: number;
  rMultiple: number | null;
  exitReason: ExitReason;
  /** True when SL and TP both fell inside the exit bar (stop-first rule). */
  ambiguous: boolean;
  /** Total commissions charged for this leg (entry share + exit). */
  costs: number;
}

export interface BacktestSummary {
  netPnl: number;
  /** Gross profit / gross loss. Infinity when there are profits and no
   *  losing trades; 0 when there are no trades or no profits. */
  profitFactor: number;
  /** Fraction of closed legs that were profitable, 0..1 (NOT percent). */
  winRate: number;
  /** Largest peak-to-trough fall of the equity curve, in cash (>= 0). */
  maxDrawdown: number;
  /** Per-trade Sharpe (mean / stdev of per-trade returns). NOT annualised. */
  sharpe: number;
  /** Mean R-multiple over legs that had an initial stop. null if none. */
  expectancyR: number | null;
  tradeCount: number;
  avgWin: number;
  avgLoss: number;
  /** Net P&L grouped by exit month, key 'YYYY-MM' (UTC). */
  monthlyPnl: Record<string, number>;
}

export interface BacktestResult {
  trades: BacktestTrade[];
  summary: BacktestSummary;
  /** Equity at start, then after every bar. Length = bars.length + 1. */
  equityCurve: number[];
  warnings: string[];
  /** How SL+TP collisions inside one bar were resolved. */
  intrabarRule: 'stop-first';
}

interface OpenInfo {
  entryTime: number;
  equityAtEntry: number;
}

function tradeFromLeg(
  leg: ClosedLeg,
  assetClass: AssetClass,
  openInfo: OpenInfo,
  legIndex: number,
): BacktestTrade {
  return {
    id: `${leg.positionId}#${legIndex}`,
    positionId: leg.positionId,
    symbol: leg.symbol,
    assetClass,
    side: leg.side,
    entryTime: openInfo.entryTime,
    exitTime: leg.closedAt,
    entryPrice: leg.entryPrice,
    exitPrice: leg.exitPrice,
    size: leg.size,
    pnl: leg.pnl,
    rMultiple: leg.rMultiple,
    exitReason: leg.exitReason,
    ambiguous: leg.ambiguous,
    costs: leg.grossPnl - leg.pnl,
  };
}

function monthKey(ms: number): string {
  const d = new Date(ms);
  const m = `${d.getUTCMonth() + 1}`.padStart(2, '0');
  return `${d.getUTCFullYear()}-${m}`;
}

export function summariseTrades(
  trades: readonly BacktestTrade[],
  equityCurve: readonly number[],
  equityAtEntry: ReadonlyMap<string, number>,
): BacktestSummary {
  let netPnl = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let wins = 0;
  const monthlyPnl: Record<string, number> = {};
  const returns: number[] = [];
  const rValues: number[] = [];

  for (const t of trades) {
    netPnl += t.pnl;
    if (t.pnl > 0) {
      grossProfit += t.pnl;
      wins += 1;
    } else if (t.pnl < 0) {
      grossLoss += -t.pnl;
    }
    const key = monthKey(t.exitTime);
    monthlyPnl[key] = (monthlyPnl[key] ?? 0) + t.pnl;
    const eq = equityAtEntry.get(t.id) ?? equityAtEntry.get(t.positionId);
    if (eq !== undefined && eq > 0) returns.push(t.pnl / eq);
    if (t.rMultiple !== null) rValues.push(t.rMultiple);
  }

  let maxDrawdown = 0;
  let peak = -Infinity;
  for (const e of equityCurve) {
    if (e > peak) peak = e;
    if (peak - e > maxDrawdown) maxDrawdown = peak - e;
  }

  let sharpe = 0;
  if (returns.length >= 2) {
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance =
      returns.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (returns.length - 1);
    const stdev = Math.sqrt(variance);
    sharpe = stdev > 0 ? mean / stdev : 0;
  }

  const winTrades = trades.filter((t) => t.pnl > 0);
  const lossTrades = trades.filter((t) => t.pnl < 0);

  return {
    netPnl,
    profitFactor:
      grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
    winRate: trades.length > 0 ? wins / trades.length : 0,
    maxDrawdown,
    sharpe,
    expectancyR:
      rValues.length > 0
        ? rValues.reduce((a, b) => a + b, 0) / rValues.length
        : null,
    tradeCount: trades.length,
    avgWin:
      winTrades.length > 0
        ? winTrades.reduce((a, t) => a + t.pnl, 0) / winTrades.length
        : 0,
    avgLoss:
      lossTrades.length > 0
        ? lossTrades.reduce((a, t) => a + t.pnl, 0) / lossTrades.length
        : 0,
    monthlyPnl,
  };
}

/**
 * Run a backtest. See the file header for execution rules.
 *
 * Note on ordering within a bar: an open position is first resolved
 * against the bar (SL/TP/etc.), then the strategy is consulted and any
 * entry fills at that bar's close — so a position can never be stopped
 * out by the same bar it was entered on.
 */
export function runBacktest(
  bars: readonly Bar[],
  strategy: StrategyCallback,
  config: BacktestConfig,
): BacktestResult {
  const startingBalance = config.startingBalance ?? 10_000;
  const riskPct = config.riskPct ?? 1;
  const pointValue = config.pointValue ?? 1;

  let account: PaperAccount = createAccount(startingBalance);
  let position: Position | null = null;
  let openInfo: OpenInfo | null = null;
  let positionCounter = 0;
  let legCounter = 0;

  const trades: BacktestTrade[] = [];
  const equityAtEntry = new Map<string, number>();
  const equityCurve: number[] = [startingBalance];

  const recordLeg = (leg: ClosedLeg, info: OpenInfo): void => {
    legCounter += 1;
    const trade = tradeFromLeg(leg, config.assetClass, info, legCounter);
    trades.push(trade);
    equityAtEntry.set(trade.id, info.equityAtEntry);
  };

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    if (bar === undefined) continue;

    // 1. Resolve an open position against this bar.
    if (position !== null && openInfo !== null) {
      const result = processBar(position, bar);
      for (const leg of result.legs) {
        account = { ...account, cash: account.cash + leg.pnl };
        recordLeg(leg, openInfo);
      }
      position = result.position;
      if (position === null) openInfo = null;
    }

    // 2. Consult the strategy with a slice that ends at this bar.
    const equityNow =
      account.cash + (position ? unrealisedPnlNet(position, bar.c) : 0);
    const decision = strategy({
      bars: bars.slice(0, i + 1),
      index: i,
      position,
      equity: equityNow,
      cash: account.cash,
    });

    // 3. Strategy exit fills at this bar's close.
    if (decision?.exit && position !== null && openInfo !== null) {
      const closed = closePosition(account, position, bar.c, 'strategy-exit', bar.t);
      account = closed.account;
      recordLeg(closed.leg, openInfo);
      position = null;
      openInfo = null;
    }

    // 4. Entry (only when flat) fills at this bar's close.
    if (decision?.enter && position === null) {
      const spec = decision.enter;
      const equity = account.cash;
      let size = spec.size;
      if (size === undefined && spec.stopLoss !== undefined) {
        size = sizeByRisk(equity, riskPct, bar.c, spec.stopLoss, pointValue);
      }
      if (size === undefined) size = config.defaultSize ?? 1;
      if (size > 0) {
        positionCounter += 1;
        const opened = openPosition(account, {
          id: `bt-${positionCounter}`,
          symbol: config.symbol,
          assetClass: config.assetClass,
          side: spec.side,
          size,
          price: bar.c,
          stopLoss: spec.stopLoss,
          takeProfit: spec.takeProfit,
          trailingStopDistance: spec.trailingStopDistance,
          breakEvenAtR: spec.breakEvenAtR,
          partialTakeProfit: spec.partialTakeProfit,
          maxBars: spec.maxBars,
          pointValue,
          costModel: config.costModel,
          openedAt: bar.t,
        });
        account = opened.account;
        position = opened.position;
        openInfo = { entryTime: bar.t, equityAtEntry: equity };
      }
    }

    // 5. Mark equity at this bar's close.
    equityCurve.push(
      account.cash + (position ? unrealisedPnlNet(position, bar.c) : 0),
    );
  }

  // Force-close anything still open at the final bar's close.
  const lastBar = bars[bars.length - 1];
  if (position !== null && openInfo !== null && lastBar !== undefined) {
    const closed = closePosition(account, position, lastBar.c, 'end-of-data', lastBar.t);
    account = closed.account;
    recordLeg(closed.leg, openInfo);
    position = null;
    openInfo = null;
    // Replace the final mark with the realised equity (no position left).
    equityCurve[equityCurve.length - 1] = account.cash;
  }

  const summary = summariseTrades(trades, equityCurve, equityAtEntry);
  const warnings: string[] = [];
  if (summary.tradeCount < 30) {
    warnings.push(
      `Only ${summary.tradeCount} trade(s): below the 30-trade minimum for a ` +
        'statistically meaningful result — treat this as indicative, not proven (SPEC.md §9).',
    );
  }
  if (trades.some((t) => t.ambiguous)) {
    warnings.push(
      'Some trades had both SL and TP inside one bar; they were resolved stop-first (intrabar rule).',
    );
  }

  return { trades, summary, equityCurve, warnings, intrabarRule: 'stop-first' };
}

/* ------------------------------------------------------------------ */
/* Starter strategies (SPEC.md §9)                                     */
/*                                                                     */
/* Both factories return stateless callbacks: every decision is a pure */
/* function of the sliced bars they are handed, so there is no hidden  */
/* state that could smuggle future information in. Indicators are      */
/* recomputed on the slice each bar (O(n^2) overall) — acceptable for  */
/* v2 data sizes, and it guarantees the values are exactly what a live */
/* chart would have shown at that bar.                                */
/* ------------------------------------------------------------------ */

/** Entry-time SL/TP levels. Percentage distances are preferred: they are
 *  computed from the entry close itself, so stop tightness is constant
 *  across a run and no future price leaks into the parameter. */
function entryLevels(
  side: Side,
  close: number,
  params: { stopDistance?: number; takeProfitDistance?: number; stopPct?: number; takeProfitPct?: number },
): { stopLoss?: number; takeProfit?: number } {
  const dirSign = side === 'long' ? 1 : -1;
  const stopDist = params.stopDistance ?? (params.stopPct !== undefined ? (close * params.stopPct) / 100 : undefined);
  const tpDist = params.takeProfitDistance ?? (params.takeProfitPct !== undefined ? (close * params.takeProfitPct) / 100 : undefined);
  return {
    stopLoss: stopDist !== undefined ? close - dirSign * stopDist : undefined,
    takeProfit: tpDist !== undefined ? close + dirSign * tpDist : undefined,
  };
}

export interface MaCrossoverParams {
  fastPeriod?: number;
  slowPeriod?: number;
  ma?: 'ema' | 'sma';
  allowShort?: boolean;
  /** Fixed distances (price units) from the entry close for SL / TP. */
  stopDistance?: number;
  takeProfitDistance?: number;
  /** Percentage distances from the entry close (preferred over fixed). */
  stopPct?: number;
  takeProfitPct?: number;
  trailingStopDistance?: number;
}

export function maCrossoverStrategy(params: MaCrossoverParams = {}): StrategyCallback {
  const fast = params.fastPeriod ?? 9;
  const slow = params.slowPeriod ?? 21;
  const maFn = params.ma === 'sma' ? sma : ema;
  const allowShort = params.allowShort ?? false;

  return ({ bars, position }) => {
    const i = bars.length - 1;
    if (i < 1) return null;
    const fastLine = maFn(bars, fast);
    const slowLine = maFn(bars, slow);
    const f = fastLine[i];
    const s = slowLine[i];
    const fp = fastLine[i - 1];
    const sp = slowLine[i - 1];
    if (f == null || s == null || fp == null || sp == null) return null;

    const crossUp = fp <= sp && f > s;
    const crossDown = fp >= sp && f < s;
    const close = bars[i]?.c;
    if (close === undefined) return null;

    if (position !== null) {
      if (position.side === 'long' && crossDown) return { exit: true };
      if (position.side === 'short' && crossUp) return { exit: true };
      return null;
    }
    if (crossUp) {
      return {
        enter: { side: 'long', ...entryLevels('long', close, params), trailingStopDistance: params.trailingStopDistance },
      };
    }
    if (crossDown && allowShort) {
      return {
        enter: { side: 'short', ...entryLevels('short', close, params), trailingStopDistance: params.trailingStopDistance },
      };
    }
    return null;
  };
}

export interface RsiMeanReversionParams {
  period?: number;
  oversold?: number;
  overbought?: number;
  /** RSI level at which a long exits (shorts exit at 100 - exitLevel). */
  exitLevel?: number;
  allowShort?: boolean;
  stopDistance?: number;
  takeProfitDistance?: number;
  /** Percentage distances from the entry close (preferred over fixed). */
  stopPct?: number;
  takeProfitPct?: number;
}

export function rsiMeanReversionStrategy(
  params: RsiMeanReversionParams = {},
): StrategyCallback {
  const period = params.period ?? 14;
  const oversold = params.oversold ?? 30;
  const overbought = params.overbought ?? 70;
  const exitLevel = params.exitLevel ?? 55;
  const allowShort = params.allowShort ?? false;

  return ({ bars, position }) => {
    const i = bars.length - 1;
    if (i < 1) return null;
    const line = rsi(bars, period);
    const cur = line[i];
    const prev = line[i - 1];
    if (cur == null || prev == null) return null;
    const close = bars[i]?.c;
    if (close === undefined) return null;

    if (position !== null) {
      if (position.side === 'long' && cur >= exitLevel) return { exit: true };
      if (position.side === 'short' && cur <= 100 - exitLevel) return { exit: true };
      return null;
    }
    // Enter only when RSI crosses BACK out of the extreme zone — buying
    // the turn, not the falling knife.
    if (prev < oversold && cur >= oversold) {
      return { enter: { side: 'long', ...entryLevels('long', close, params) } };
    }
    if (allowShort && prev > overbought && cur <= overbought) {
      return { enter: { side: 'short', ...entryLevels('short', close, params) } };
    }
    return null;
  };
}

export interface RangeBreakoutParams {
  /** Bars in the entry channel (Donchian lookback). Default 20. */
  lookback?: number;
  /** Bars in the exit channel. Default 10. */
  exitLookback?: number;
  allowShort?: boolean;
  /** Fixed distances (price units) from the entry close for SL / TP. */
  stopDistance?: number;
  takeProfitDistance?: number;
  /** Percentage distances from the entry close (preferred over fixed). */
  stopPct?: number;
  takeProfitPct?: number;
}

/**
 * Donchian range-breakout strategy.
 *
 * NO LOOKAHEAD, by construction: on the current bar `i` (the last bar
 * of the slice the engine hands the callback), both channels are
 * computed over bars BEFORE the current bar only — the entry channel
 * over `bars[i - lookback .. i - 1]` and the exit channel over
 * `bars[i - exitLookback .. i - 1]`. The current bar contributes only
 * its CLOSE, which is compared against those prior-bar extremes; its
 * own high/low never enter the channel it is tested against, so a bar
 * cannot break out of a range that includes itself.
 *
 * Rules: flat and close above the entry channel's highest high ->
 * long (mirrored for shorts when `allowShort`); in a long and close
 * below the exit channel's lowest low -> exit (mirrored for shorts).
 * SL/TP levels, when configured, come from `entryLevels` — derived
 * from the entry close, like the other starter strategies.
 */
export function rangeBreakoutStrategy(
  params: RangeBreakoutParams = {},
): StrategyCallback {
  const lookback = params.lookback ?? 20;
  const exitLookback = params.exitLookback ?? 10;
  const allowShort = params.allowShort ?? false;

  /** Highest high / lowest low over bars[i - n .. i - 1] — strictly
   *  before the current bar `i`. Caller guarantees bars.length >= n + 1. */
  const channel = (bars: readonly Bar[], i: number, n: number): { hh: number; ll: number } => {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - n; j < i; j += 1) {
      const b = bars[j];
      if (b === undefined) continue;
      if (b.h > hh) hh = b.h;
      if (b.l < ll) ll = b.l;
    }
    return { hh, ll };
  };

  return ({ bars, position }) => {
    const i = bars.length - 1;
    const current = bars[i];
    if (current === undefined) return null;
    const close = current.c;

    if (position !== null) {
      if (bars.length < exitLookback + 1) return null;
      const { hh, ll } = channel(bars, i, exitLookback);
      if (position.side === 'long' && close < ll) return { exit: true };
      if (position.side === 'short' && close > hh) return { exit: true };
      return null;
    }

    if (bars.length < lookback + 1) return null;
    const { hh, ll } = channel(bars, i, lookback);
    if (close > hh) {
      return { enter: { side: 'long', ...entryLevels('long', close, params) } };
    }
    if (allowShort && close < ll) {
      return { enter: { side: 'short', ...entryLevels('short', close, params) } };
    }
    return null;
  };
}
