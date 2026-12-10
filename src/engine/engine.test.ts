/**
 * Engine tests (SPEC.md §14). Every expected number below is computed by
 * hand in the comment above its assertion — if an assertion and its
 * comment disagree, the comment is the spec and the code is wrong.
 */

import type { Bar } from '../core/types';
import {
  maCrossoverStrategy,
  runBacktest,
  type StrategyCallback,
} from './backtest';
import { makeEntryFromTrade, sessionOf, winRateBy } from './journal';
import {
  checkDailyLossLockout,
  closePosition,
  createAccount,
  isDailyLossLocked,
  openPosition,
  processBar,
  sizeByRisk,
  ZERO_COSTS,
  type CostModel,
  type Position,
} from './paper';

const T0 = Date.UTC(2026, 0, 5, 0, 0, 0); // Mon 2026-01-05 00:00 UTC
const H = 3_600_000;

function bar(i: number, o: number, h: number, l: number, c: number): Bar {
  return { t: T0 + i * H, o, h, l, c, v: 1000 };
}

function longPosition(overrides: Partial<Parameters<typeof openPosition>[1]> = {}): Position {
  const { position } = openPosition(createAccount(10_000), {
    id: 'p1',
    symbol: 'BTC',
    assetClass: 'crypto',
    side: 'long',
    size: 20,
    price: 100,
    stopLoss: 95,
    takeProfit: 110,
    costModel: ZERO_COSTS,
    openedAt: T0,
    ...overrides,
  });
  return position;
}

describe('sizeByRisk', () => {
  it('sizes from equity, risk % and stop distance', () => {
    // Hand-computed: equity 10,000, risk 1% -> $100 risk cash.
    // Entry 100, stop 95 -> $5 risk per unit. 100 / 5 = 20 units.
    expect(sizeByRisk(10_000, 1, 100, 95, 1)).toBe(20);
  });

  it('honours pointValue (FX standard lot)', () => {
    // Entry 1.1000, stop 1.0950 -> 0.0050 per unit; pointValue 100,000
    // -> $500 risk per unit. $100 risk cash / 500 = 0.2 units (lots).
    expect(sizeByRisk(10_000, 1, 1.1, 1.095, 100_000)).toBeCloseTo(0.2, 6);
  });

  it('returns 0 when entry equals stop', () => {
    expect(sizeByRisk(10_000, 1, 100, 100, 1)).toBe(0);
  });
});

describe('processBar SL/TP resolution', () => {
  it('closes at the stop when the stop is hit', () => {
    // Long 20 @ 100, SL 95, TP 110, zero costs.
    // Bar dips to 94 -> stop hit, fill at 95. P&L = (95-100)*20 = -100.
    // Initial risk = 5 * 20 = 100 -> R = -100/100 = -1.
    const result = processBar(longPosition(), bar(1, 100, 102, 94, 99));
    expect(result.position).toBeNull();
    expect(result.legs).toHaveLength(1);
    const leg = result.legs[0]!;
    expect(leg.exitReason).toBe('stop-loss');
    expect(leg.exitPrice).toBe(95);
    expect(leg.pnl).toBe(-100);
    expect(leg.rMultiple).toBe(-1);
    expect(leg.ambiguous).toBe(false);
  });

  it('closes at the target when only the target is hit', () => {
    // Bar rises to 111, low 99 stays above the 95 stop -> TP fill at 110.
    // P&L = (110-100)*20 = +200, R = 200/100 = +2.
    const result = processBar(longPosition(), bar(1, 100, 111, 99, 108));
    expect(result.position).toBeNull();
    const leg = result.legs[0]!;
    expect(leg.exitReason).toBe('take-profit');
    expect(leg.exitPrice).toBe(110);
    expect(leg.pnl).toBe(200);
    expect(leg.rMultiple).toBe(2);
    expect(leg.ambiguous).toBe(false);
  });

  it('applies the stop-first rule when SL and TP are both inside one bar', () => {
    // Bar range 94..111 covers BOTH the 95 stop and the 110 target.
    // OHLC cannot say which was touched first -> stop-first (SPEC §9):
    // fill at 95, P&L -100, and the leg is flagged ambiguous.
    const result = processBar(longPosition(), bar(1, 100, 111, 94, 105));
    expect(result.position).toBeNull();
    const leg = result.legs[0]!;
    expect(leg.exitReason).toBe('stop-loss');
    expect(leg.exitPrice).toBe(95);
    expect(leg.pnl).toBe(-100);
    expect(leg.ambiguous).toBe(true);
  });
});

describe('processBar trailing stop and break-even', () => {
  it('trails the stop up behind the bar high, effective next bar', () => {
    // Long 10 @ 100, SL 95, trailing distance 5, zero costs.
    // Bar 1: high 105, low 99 -> no stop hit (99 > 95); after the bar the
    // stop trails to 105 - 5 = 100.
    const pos = longPosition({ size: 10, takeProfit: undefined, trailingStopDistance: 5 });
    const r1 = processBar(pos, bar(1, 100, 105, 99, 104));
    expect(r1.legs).toHaveLength(0);
    expect(r1.position).not.toBeNull();
    expect(r1.position!.stopLoss).toBe(100);

    // Bar 2: low 99 <= trailed stop 100 -> closed at 100.
    // P&L = (100-100)*10 = 0 (scratch trade, protected by the trail).
    const r2 = processBar(r1.position!, bar(2, 100, 101, 99, 100));
    expect(r2.position).toBeNull();
    expect(r2.legs[0]!.exitReason).toBe('stop-loss');
    expect(r2.legs[0]!.exitPrice).toBe(100);
    expect(r2.legs[0]!.pnl).toBe(0);
  });

  it('moves the stop to break-even once price reaches 1R', () => {
    // Long @ 100, SL 95 -> risk per unit 5, 1R level = 105.
    // Bar reaches high 106 -> break-even arms; stop moves to 100.
    const pos = longPosition({ size: 10, takeProfit: undefined, breakEvenAtR: 1 });
    const r = processBar(pos, bar(1, 100, 106, 99, 105));
    expect(r.legs).toHaveLength(0);
    expect(r.position!.breakEvenMoved).toBe(true);
    expect(r.position!.stopLoss).toBe(100);
  });

  it('closes a partial take-profit fraction at its R level', () => {
    // Long 20 @ 100, SL 95 (risk 5/unit), partial 50% at 1R -> level 105.
    // Bar high 106 reaches it: leg = half the original size = 10 units
    // at 105 -> P&L = (105-100)*10 = +50, R = 50 / (5*10) = +1.
    // Remaining size 10, partial marked done, position still open.
    const pos = longPosition({ partialTakeProfit: { fraction: 0.5, atR: 1 } });
    const r = processBar(pos, bar(1, 100, 106, 99, 105));
    expect(r.legs).toHaveLength(1);
    const leg = r.legs[0]!;
    expect(leg.exitReason).toBe('partial-take-profit');
    expect(leg.size).toBe(10);
    expect(leg.pnl).toBe(50);
    expect(leg.rMultiple).toBe(1);
    expect(r.position).not.toBeNull();
    expect(r.position!.size).toBe(10);
    expect(r.position!.partialTakeProfit!.done).toBe(true);
  });
});

describe('costs', () => {
  it('applies half-spread on entry and exit plus flat commissions', () => {
    // spreadBps 100 = 1% total spread -> 0.5% per side. Commission $1
    // per trade (entry) and $1 per closing leg.
    // Long 10, raw entry 100 -> effective entry 100 * 1.005 = 100.50.
    // Raw exit 110 -> effective exit 110 * 0.995 = 109.45.
    // Gross = (109.45 - 100.50) * 10 = 89.50.
    // Net = 89.50 - 1 (entry) - 1 (exit) = 87.50. Cash 10,000 -> 10,087.50.
    const costs: CostModel = { spreadBps: 100, commissionPerTrade: 1 };
    const account = createAccount(10_000);
    const { position } = openPosition(account, {
      id: 'pc',
      symbol: 'AAPL',
      assetClass: 'stock',
      side: 'long',
      size: 10,
      price: 100,
      costModel: costs,
      openedAt: T0,
    });
    expect(position.entryPrice).toBeCloseTo(100.5, 8);
    const closed = closePosition(account, position, 110, 'manual', T0 + H);
    expect(closed.leg.grossPnl).toBeCloseTo(89.5, 6);
    expect(closed.leg.pnl).toBeCloseTo(87.5, 6);
    expect(closed.account.cash).toBeCloseTo(10_087.5, 6);
  });
});

describe('daily-loss lockout', () => {
  it('locks when realised losses reach an amount limit', () => {
    // Limit $200. Today at -$250 -> locked, buffer exhausted.
    const locked = checkDailyLossLockout(-250, { mode: 'amount', value: 200 });
    expect(locked.locked).toBe(true);
    expect(locked.limitAmount).toBe(200);
    expect(locked.remainingBuffer).toBe(0);
    // Today at -$150 -> not locked, $50 of buffer left.
    const ok = checkDailyLossLockout(-150, { mode: 'amount', value: 200 });
    expect(ok.locked).toBe(false);
    expect(ok.remainingBuffer).toBe(50);
  });

  it('converts a percent limit using day-start equity', () => {
    // 2% of $10,000 day-start equity = $200 limit; -$250 breaches it.
    expect(isDailyLossLocked(-250, { mode: 'percent', value: 2 }, 10_000)).toBe(true);
    expect(isDailyLossLocked(-100, { mode: 'percent', value: 2 }, 10_000)).toBe(false);
  });
});

describe('runBacktest on a hand-computed fixture', () => {
  /*
   * Fixture (hourly bars, zero costs, start balance $10,000):
   *   b0 100/101/99/100   strategy enters long 10 @ close 100, SL 95, TP 110
   *   b1 100/103/99/102   no exit (103 < 110, 99 > 95)   equity 10,020
   *   b2 102/104/101/103  no exit                        equity 10,030
   *   b3 103/106/102/105  no exit                        equity 10,050
   *   b4 105/111/104/110  TP hit at 110 -> P&L (110-100)*10 = +100, R = 100/50 = +2
   *   b5 110/111/109/110  flat                           equity 10,100
   * Expected: 1 trade, netPnl +100, winRate 1, profitFactor Infinity,
   * expectancyR +2, maxDrawdown 0, final equity 10,100,
   * equityCurve [10000, 10000, 10020, 10030, 10050, 10100, 10100].
   */
  const bars: Bar[] = [
    bar(0, 100, 101, 99, 100),
    bar(1, 100, 103, 99, 102),
    bar(2, 102, 104, 101, 103),
    bar(3, 103, 106, 102, 105),
    bar(4, 105, 111, 104, 110),
    bar(5, 110, 111, 109, 110),
  ];

  it('matches the hand-computed outcome trade-for-trade', () => {
    const seenLengths: number[] = [];
    const strategy: StrategyCallback = (ctx) => {
      seenLengths.push(ctx.bars.length);
      if (ctx.index === 0 && ctx.position === null) {
        return { enter: { side: 'long', size: 10, stopLoss: 95, takeProfit: 110 } };
      }
      return null;
    };
    const result = runBacktest(bars, strategy, {
      symbol: 'BTC',
      assetClass: 'crypto',
      startingBalance: 10_000,
      costModel: ZERO_COSTS,
    });

    // No lookahead: on bar i the strategy saw exactly i+1 bars.
    expect(seenLengths).toEqual([1, 2, 3, 4, 5, 6]);

    expect(result.trades).toHaveLength(1);
    const trade = result.trades[0]!;
    expect(trade.entryPrice).toBe(100);
    expect(trade.exitPrice).toBe(110);
    expect(trade.exitReason).toBe('take-profit');
    expect(trade.ambiguous).toBe(false);
    expect(trade.pnl).toBe(100);
    expect(trade.rMultiple).toBe(2);

    expect(result.summary.tradeCount).toBe(1);
    expect(result.summary.netPnl).toBe(100);
    expect(result.summary.winRate).toBe(1);
    expect(result.summary.profitFactor).toBe(Infinity);
    expect(result.summary.expectancyR).toBe(2);
    expect(result.summary.maxDrawdown).toBe(0);
    expect(result.equityCurve).toEqual([10_000, 10_000, 10_020, 10_030, 10_050, 10_100, 10_100]);
    expect(result.intrabarRule).toBe('stop-first');
  });

  it('runs a starter strategy without crashing', () => {
    const result = runBacktest(bars, maCrossoverStrategy({ fastPeriod: 2, slowPeriod: 3 }), {
      symbol: 'BTC',
      assetClass: 'crypto',
      costModel: ZERO_COSTS,
    });
    expect(result.equityCurve).toHaveLength(bars.length + 1);
    expect(result.summary.tradeCount).toBeGreaterThanOrEqual(0);
  });
});

describe('journal helpers', () => {
  it('derives sessions from UTC hour (approximation)', () => {
    expect(sessionOf(Date.UTC(2026, 0, 5, 3))).toBe('Asia');
    expect(sessionOf(Date.UTC(2026, 0, 5, 10))).toBe('London');
    expect(sessionOf(Date.UTC(2026, 0, 5, 20))).toBe('New York');
  });

  it('groups win rate and expectancy by setup tag', () => {
    // Two closed 'breakout' trades: +100 at +2R and -50 at -1R.
    // -> trades 2, wins 1, winRate 0.5, netPnl +50, expectancy (2 + -1)/2 = +0.5R.
    const entries = [
      makeEntryFromTrade({
        tradeId: 'j1', symbol: 'BTC', timeframe: '1h', side: 'long',
        entry: 100, exit: 110, size: 10, pnl: 100, rMultiple: 2,
        source: 'live-paper', openedAt: T0, closedAt: T0 + H, setupTag: 'breakout',
      }),
      makeEntryFromTrade({
        tradeId: 'j2', symbol: 'BTC', timeframe: '1h', side: 'long',
        entry: 100, exit: 95, size: 10, pnl: -50, rMultiple: -1,
        source: 'live-paper', openedAt: T0, closedAt: T0 + 2 * H, setupTag: 'breakout',
      }),
    ];
    const bySetup = winRateBy(entries, 'setupTag');
    expect(bySetup['breakout']!.trades).toBe(2);
    expect(bySetup['breakout']!.winRate).toBe(0.5);
    expect(bySetup['breakout']!.netPnl).toBe(50);
    expect(bySetup['breakout']!.expectancyR).toBe(0.5);
  });
});
