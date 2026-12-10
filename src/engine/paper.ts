/**
 * Pure paper-trading engine (SPEC.md §8).
 *
 * No storage, no React, no I/O, no dependencies. Every function takes
 * plain data and returns NEW objects (inputs are never mutated), so the
 * same maths can be unit-tested, run live in the Portfolio tab, and be
 * reused by the backtest engine (`backtest.ts` imports from here, so the
 * SL/TP resolution rules live in exactly one place).
 *
 * Price / cost conventions (read before touching the maths):
 * - Stop-loss / take-profit levels are RAW market prices, compared
 *   against raw bar OHLC — the same numbers the user drew on the chart.
 * - `entryPrice` on a position is the EFFECTIVE fill price after spread.
 *   The spread model charges half the spread on entry and half on exit:
 *   a long enters at `raw * (1 + halfSpread)` and exits at
 *   `raw * (1 - halfSpread)`; a short is mirrored.
 * - Commission is a flat `commissionPerTrade`, charged once on entry and
 *   once per closing leg. The entry commission is NOT taken from cash at
 *   open time; it is stored on the position and deducted (pro-rata by
 *   size) inside each closing leg's net P&L, so an account's cash only
 *   ever moves when a leg closes.
 * - `pointValue` is the cash value of a 1.0 price move for 1 unit of
 *   size (default 1: stocks shares, crypto units, metals oz). For FX,
 *   pass e.g. 100000 for a standard lot quoted in the pair's price.
 */

import type { AssetClass, Bar, SymbolId } from '../core/types';

export type Side = 'long' | 'short';

export type ExitReason =
  | 'stop-loss'
  | 'take-profit'
  | 'partial-take-profit'
  | 'time-stop'
  | 'manual'
  | 'strategy-exit'
  | 'end-of-data';

/** Per-class (or per-trade) cost model. There is no zero-cost default in
 *  the UI — callers must pass a model explicitly (SPEC.md §9 honesty rule
 *  applies to paper trades too). Tests pass an explicit zero model. */
export interface CostModel {
  /** Total bid/ask spread, in basis points of price (100 bps = 1%). */
  spreadBps: number;
  /** Flat commission charged on entry, and again on each closing leg. */
  commissionPerTrade: number;
}

export const ZERO_COSTS: CostModel = { spreadBps: 0, commissionPerTrade: 0 };

export interface PaperAccount {
  cash: number;
  startingBalance: number;
}

export function createAccount(startingBalance = 10_000): PaperAccount {
  return { cash: startingBalance, startingBalance };
}

export interface PartialTakeProfit {
  /** Fraction of the ORIGINAL size to close, 0 < fraction < 1. */
  fraction: number;
  /** Price level, in R multiples of the initial risk, at which to take it. */
  atR: number;
  done: boolean;
}

export interface Position {
  id: string;
  symbol: SymbolId;
  assetClass: AssetClass;
  side: Side;
  /** Remaining size, in units. Shrinks when a partial leg closes. */
  size: number;
  /** Size at open, before any partial closes. */
  originalSize: number;
  /** Effective entry fill price, after spread. P&L is measured from here. */
  entryPrice: number;
  /** The raw market price the entry was requested at. */
  rawEntryPrice: number;
  /** Current stop-loss (raw price). Moves with trailing / break-even. */
  stopLoss?: number;
  /** Stop-loss as set at entry. R-multiples are always measured against
   *  this, never against a trailed stop. */
  initialStopLoss?: number;
  /** Take-profit (raw price). SL and TP form an OCO pair: whichever is
   *  resolved first closes the (remaining) position. */
  takeProfit?: number;
  /** If set, the stop trails this distance behind the bar's extreme. */
  trailingStopDistance?: number;
  /** If set, once price reaches this R multiple the stop moves to
   *  break-even (the raw price whose effective fill equals entryPrice). */
  breakEvenAtR?: number;
  breakEvenMoved: boolean;
  partialTakeProfit?: PartialTakeProfit;
  /** If set, the position is closed at the close of the Nth bar held. */
  maxBars?: number;
  barsHeld: number;
  pointValue: number;
  costModel: CostModel;
  /** Flat entry commission, deducted pro-rata inside closing legs. */
  entryCommission: number;
  /** ms epoch (UTC) when the position was opened. */
  openedAt: number;
}

export interface OpenPositionParams {
  id: string;
  symbol: SymbolId;
  assetClass: AssetClass;
  side: Side;
  /** Units to trade. Use `sizeByRisk` to derive this from a risk %. */
  size: number;
  /** Raw market price to fill at (e.g. current quote / bar close). */
  price: number;
  stopLoss?: number;
  takeProfit?: number;
  trailingStopDistance?: number;
  breakEvenAtR?: number;
  partialTakeProfit?: { fraction: number; atR: number };
  maxBars?: number;
  pointValue?: number;
  costModel: CostModel;
  openedAt: number;
}

/** One closed piece of a position (a full close, or one partial leg). */
export interface ClosedLeg {
  positionId: string;
  symbol: SymbolId;
  side: Side;
  /** Size closed by this leg. */
  size: number;
  entryPrice: number;
  /** Effective exit fill price, after spread. */
  exitPrice: number;
  /** Raw market price the exit resolved at (stop level, TP level, …). */
  rawExitPrice: number;
  exitReason: ExitReason;
  /** Gross P&L before commissions. */
  grossPnl: number;
  /** Net P&L: gross minus this leg's share of entry commission and the
   *  leg's exit commission. This is what lands in account cash. */
  pnl: number;
  /** pnl / initial risk of this leg's size. null when the position had
   *  no stop at entry (R is undefined without an initial stop). */
  rMultiple: number | null;
  /** True when SL and TP both fell inside the resolving bar, so the
   *  intrabar order is unknowable and the stop-first rule was applied. */
  ambiguous: boolean;
  closedAt: number;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function halfSpreadFraction(costModel: CostModel): number {
  return costModel.spreadBps / 10_000 / 2;
}

function dir(side: Side): 1 | -1 {
  return side === 'long' ? 1 : -1;
}

/** Effective fill price for entering at a raw price. */
export function effectiveEntryPrice(side: Side, rawPrice: number, costModel: CostModel): number {
  const half = halfSpreadFraction(costModel);
  return side === 'long' ? rawPrice * (1 + half) : rawPrice * (1 - half);
}

/** Effective fill price for exiting at a raw price. */
export function effectiveExitPrice(side: Side, rawPrice: number, costModel: CostModel): number {
  const half = halfSpreadFraction(costModel);
  // Exiting a long means selling (crossing the spread down); a short buys back.
  return side === 'long' ? rawPrice * (1 - half) : rawPrice * (1 + half);
}

/** Gross P&L (before commissions) of `size` units between two EFFECTIVE prices. */
export function grossPnl(
  side: Side,
  entryPrice: number,
  exitPrice: number,
  size: number,
  pointValue = 1,
): number {
  return (exitPrice - entryPrice) * dir(side) * size * pointValue;
}

/** Initial risk in cash for a position/leg: distance from effective entry
 *  to the INITIAL stop, times size and point value. null if no stop. */
export function initialRisk(position: Pick<Position, 'initialStopLoss' | 'entryPrice' | 'pointValue'>, size: number): number | null {
  if (position.initialStopLoss === undefined) return null;
  return Math.abs(position.entryPrice - position.initialStopLoss) * size * position.pointValue;
}

/** R-multiple of a net P&L against a cash risk amount. null if risk is
 *  undefined or zero. */
export function rMultipleFor(pnl: number, risk: number | null): number | null {
  if (risk === null || risk === 0) return null;
  return pnl / risk;
}

/**
 * Risk-based position sizing (SPEC.md §8 default flow).
 *
 * size = (equity * riskPct / 100) / (|entry - stop| * pointValue)
 *
 * `entry` and `stop` are raw prices in the same units the user set them.
 * Returns 0 when entry equals stop (risk per unit is zero/undefined).
 *
 * Hand example: equity 10,000, riskPct 1, entry 100, stop 95, pointValue 1
 *   -> risk cash 100, per-unit risk 5, size = 20.
 */
export function sizeByRisk(
  equity: number,
  riskPct: number,
  entry: number,
  stop: number,
  pointValue = 1,
): number {
  const perUnit = Math.abs(entry - stop) * pointValue;
  if (perUnit <= 0 || equity <= 0 || riskPct <= 0) return 0;
  return (equity * riskPct) / 100 / perUnit;
}

/* ------------------------------------------------------------------ */
/* Open / close                                                        */
/* ------------------------------------------------------------------ */

export function openPosition(
  account: PaperAccount,
  params: OpenPositionParams,
): { account: PaperAccount; position: Position } {
  const position: Position = {
    id: params.id,
    symbol: params.symbol,
    assetClass: params.assetClass,
    side: params.side,
    size: params.size,
    originalSize: params.size,
    entryPrice: effectiveEntryPrice(params.side, params.price, params.costModel),
    rawEntryPrice: params.price,
    stopLoss: params.stopLoss,
    initialStopLoss: params.stopLoss,
    takeProfit: params.takeProfit,
    trailingStopDistance: params.trailingStopDistance,
    breakEvenAtR: params.breakEvenAtR,
    breakEvenMoved: false,
    partialTakeProfit: params.partialTakeProfit
      ? { ...params.partialTakeProfit, done: false }
      : undefined,
    maxBars: params.maxBars,
    barsHeld: 0,
    pointValue: params.pointValue ?? 1,
    costModel: params.costModel,
    entryCommission: params.costModel.commissionPerTrade,
    openedAt: params.openedAt,
  };
  // Cash does not move at entry: the entry commission is deducted inside
  // closing legs (see file header), so the returned account is unchanged
  // in value but still returned for a uniform call shape.
  return { account: { ...account }, position };
}

function makeLeg(
  position: Position,
  legSize: number,
  rawExitPrice: number,
  exitReason: ExitReason,
  ambiguous: boolean,
  closedAt: number,
): ClosedLeg {
  const exitPrice = effectiveExitPrice(position.side, rawExitPrice, position.costModel);
  const gross = grossPnl(position.side, position.entryPrice, exitPrice, legSize, position.pointValue);
  const entryCommissionShare =
    position.originalSize > 0
      ? position.entryCommission * (legSize / position.originalSize)
      : position.entryCommission;
  const pnl = gross - entryCommissionShare - position.costModel.commissionPerTrade;
  return {
    positionId: position.id,
    symbol: position.symbol,
    side: position.side,
    size: legSize,
    entryPrice: position.entryPrice,
    exitPrice,
    rawExitPrice,
    exitReason,
    grossPnl: gross,
    pnl,
    rMultiple: rMultipleFor(pnl, initialRisk(position, legSize)),
    ambiguous,
    closedAt,
  };
}

/** Close the entire remaining size at a raw price. */
export function closePosition(
  account: PaperAccount,
  position: Position,
  rawExitPrice: number,
  exitReason: ExitReason = 'manual',
  closedAt: number = position.openedAt,
): { account: PaperAccount; leg: ClosedLeg } {
  const leg = makeLeg(position, position.size, rawExitPrice, exitReason, false, closedAt);
  return { account: { ...account, cash: account.cash + leg.pnl }, leg };
}

/** Close a fraction (of the remaining size) at a raw price; the position
 *  continues with the reduced size. */
export function closePartial(
  account: PaperAccount,
  position: Position,
  fractionOfRemaining: number,
  rawExitPrice: number,
  exitReason: ExitReason,
  closedAt: number,
): { account: PaperAccount; position: Position; leg: ClosedLeg } {
  const legSize = position.size * fractionOfRemaining;
  const leg = makeLeg(position, legSize, rawExitPrice, exitReason, false, closedAt);
  return {
    account: { ...account, cash: account.cash + leg.pnl },
    position: { ...position, size: position.size - legSize },
    leg,
  };
}

/* ------------------------------------------------------------------ */
/* Live P&L                                                            */
/* ------------------------------------------------------------------ */

/** Unrealised gross P&L at a raw current price (spread on the exit side
 *  is included via the effective exit price; commissions excluded). */
export function unrealisedPnl(position: Position, rawCurrentPrice: number): number {
  const exit = effectiveExitPrice(position.side, rawCurrentPrice, position.costModel);
  return grossPnl(position.side, position.entryPrice, exit, position.size, position.pointValue);
}

/** Unrealised P&L net of the entry commission share and the commission
 *  that closing now would cost — the honest "if I closed now" number. */
export function unrealisedPnlNet(position: Position, rawCurrentPrice: number): number {
  return (
    unrealisedPnl(position, rawCurrentPrice) -
    position.entryCommission * (position.size / position.originalSize || 0) -
    position.costModel.commissionPerTrade
  );
}

/** Account equity = cash + net unrealised P&L of all open positions.
 *  `prices` maps symbol -> raw current price; positions without a price
 *  are valued at their entry (zero P&L) rather than crashing. */
export function accountEquity(
  account: PaperAccount,
  positions: readonly Position[],
  prices: Readonly<Record<SymbolId, number>>,
): number {
  let equity = account.cash;
  for (const p of positions) {
    const price = prices[p.symbol];
    equity += price === undefined ? 0 : unrealisedPnlNet(p, price);
  }
  return equity;
}

/* ------------------------------------------------------------------ */
/* Bar processing: SL/TP (OCO), partial TP, break-even, trailing, time */
/* ------------------------------------------------------------------ */

export interface ProcessBarResult {
  /** The still-open position (possibly with a moved stop / reduced size),
   *  or null when the bar closed it completely. */
  position: Position | null;
  /** Legs closed by this bar (0, 1, or 2: a partial leg can be followed
   *  by a full close only via the time-stop at the same bar's close). */
  legs: ClosedLeg[];
}

function stopHit(position: Position, bar: Bar): boolean {
  if (position.stopLoss === undefined) return false;
  return position.side === 'long' ? bar.l <= position.stopLoss : bar.h >= position.stopLoss;
}

function tpHit(position: Position, bar: Bar): boolean {
  if (position.takeProfit === undefined) return false;
  return position.side === 'long' ? bar.h >= position.takeProfit : bar.l <= position.takeProfit;
}

/** Raw exit price when a stop is hit: the stop level, or the bar's open
 *  when the bar gapped through it (you cannot fill better than the open). */
function stopExitRaw(position: Position, bar: Bar): number {
  const sl = position.stopLoss as number;
  return position.side === 'long' ? Math.min(sl, bar.o) : Math.max(sl, bar.o);
}

/** Raw exit price when the TP is hit: the TP level, or the open on a gap. */
function tpExitRaw(position: Position, bar: Bar): number {
  const tp = position.takeProfit as number;
  return position.side === 'long' ? Math.max(tp, bar.o) : Math.min(tp, bar.o);
}

/** Raw price at which the effective exit fill equals the effective entry
 *  — the true break-even stop level, gross of commissions. */
function breakEvenRawPrice(position: Position): number {
  const half = halfSpreadFraction(position.costModel);
  return position.side === 'long'
    ? position.entryPrice / (1 - half || 1)
    : position.entryPrice / (1 + half);
}

/** Price (effective-entry terms) at which an R-multiple level sits. */
function rLevelPrice(position: Position, r: number): number | null {
  if (position.initialStopLoss === undefined) return null;
  const riskPerUnit = Math.abs(position.entryPrice - position.initialStopLoss);
  return position.entryPrice + dir(position.side) * r * riskPerUnit;
}

/**
 * Advance a position by one bar.
 *
 * Resolution order inside the bar (deliberately conservative, SPEC.md §9):
 * 1. SL/TP are checked against the stop as it stood at the bar's OPEN
 *    (trailing / break-even moves from earlier bars only). If both SL and
 *    TP fall inside this bar, the order they were touched is unknowable
 *    from OHLC, so the STOP resolves first and the leg is flagged
 *    `ambiguous: true`.
 * 2. A configured partial take-profit whose level the bar reached closes
 *    its fraction at that level.
 * 3. Time stop: after `maxBars` bars held, close the remainder at the
 *    bar's close.
 * 4. Only then are break-even and trailing-stop moves computed from this
 *    bar's extreme — they take effect from the NEXT bar, never this one.
 */
export function processBar(position: Position, bar: Bar): ProcessBarResult {
  const legs: ClosedLeg[] = [];
  let pos: Position = { ...position, barsHeld: position.barsHeld + 1 };

  // 1. OCO stop / target, stop-first on ambiguity.
  const hitStop = stopHit(pos, bar);
  const hitTp = tpHit(pos, bar);
  if (hitStop || hitTp) {
    if (hitStop) {
      legs.push(
        makeLeg(pos, pos.size, stopExitRaw(pos, bar), 'stop-loss', hitTp, bar.t),
      );
    } else {
      legs.push(makeLeg(pos, pos.size, tpExitRaw(pos, bar), 'take-profit', false, bar.t));
    }
    return { position: null, legs };
  }

  // 2. Partial take-profit.
  const partial = pos.partialTakeProfit;
  if (partial && !partial.done && pos.initialStopLoss !== undefined) {
    const level = rLevelPrice(pos, partial.atR);
    if (level !== null) {
      const reached = pos.side === 'long' ? bar.h >= level : bar.l <= level;
      if (reached) {
        // The level is in effective-entry terms; with a zero-spread model
        // it is the raw price too. Convert back to a raw exit price.
        const half = halfSpreadFraction(pos.costModel);
        const rawLevel =
          pos.side === 'long' ? level / (1 - half || 1) : level / (1 + half);
        const legSize = pos.originalSize * partial.fraction;
        if (legSize > 0 && legSize < pos.size) {
          legs.push(makeLeg(pos, legSize, rawLevel, 'partial-take-profit', false, bar.t));
          pos = {
            ...pos,
            size: pos.size - legSize,
            partialTakeProfit: { ...partial, done: true },
          };
        }
      }
    }
  }

  // 3. Time stop.
  if (pos.maxBars !== undefined && pos.barsHeld >= pos.maxBars) {
    legs.push(makeLeg(pos, pos.size, bar.c, 'time-stop', false, bar.t));
    return { position: null, legs };
  }

  // 4a. Break-even move (effective from next bar).
  if (
    pos.breakEvenAtR !== undefined &&
    !pos.breakEvenMoved &&
    pos.initialStopLoss !== undefined
  ) {
    const level = rLevelPrice(pos, pos.breakEvenAtR);
    if (level !== null) {
      const reached = pos.side === 'long' ? bar.h >= level : bar.l <= level;
      if (reached) {
        const be = breakEvenRawPrice(pos);
        const better =
          pos.stopLoss === undefined ||
          (pos.side === 'long' ? be > pos.stopLoss : be < pos.stopLoss);
        if (better) pos = { ...pos, stopLoss: be };
        pos = { ...pos, breakEvenMoved: true };
      }
    }
  }

  // 4b. Trailing stop (effective from next bar, only moves favourably).
  if (pos.trailingStopDistance !== undefined) {
    const candidate =
      pos.side === 'long'
        ? bar.h - pos.trailingStopDistance
        : bar.l + pos.trailingStopDistance;
    const better =
      pos.stopLoss === undefined ||
      (pos.side === 'long' ? candidate > pos.stopLoss : candidate < pos.stopLoss);
    if (better) pos = { ...pos, stopLoss: candidate };
  }

  return { position: pos, legs };
}

/* ------------------------------------------------------------------ */
/* Daily-loss lockout (SPEC.md §8)                                     */
/* ------------------------------------------------------------------ */

export type DailyLossLimit =
  | { mode: 'amount'; value: number }
  | { mode: 'percent'; value: number };

export interface DailyLossStatus {
  locked: boolean;
  /** The cash amount today's losses must not exceed. */
  limitAmount: number;
  /** How much more can be lost today before the lock engages (>= 0). */
  remainingBuffer: number;
}

/**
 * Daily-loss lockout check. Given today's realised P&L and the user's
 * limit, decide whether opening new trades is locked. (Closing trades is
 * always allowed — that rule lives in the UI/order layer, not here.)
 *
 * Percent mode needs the day-start equity to convert % -> cash.
 * Hand example: todayRealisedPnl -250, limit {amount, 200} -> locked.
 */
export function checkDailyLossLockout(
  todayRealisedPnl: number,
  limit: DailyLossLimit,
  dayStartEquity?: number,
): DailyLossStatus {
  const limitAmount =
    limit.mode === 'amount'
      ? limit.value
      : dayStartEquity === undefined
        ? 0
        : (dayStartEquity * limit.value) / 100;
  const locked = limitAmount > 0 && todayRealisedPnl <= -limitAmount;
  return {
    locked,
    limitAmount,
    remainingBuffer: Math.max(0, limitAmount + todayRealisedPnl),
  };
}

/** Convenience boolean form of `checkDailyLossLockout`. */
export function isDailyLossLocked(
  todayRealisedPnl: number,
  limit: DailyLossLimit,
  dayStartEquity?: number,
): boolean {
  return checkDailyLossLockout(todayRealisedPnl, limit, dayStartEquity).locked;
}
