/**
 * Range-breakout (Donchian) strategy tests. Every expected number is
 * computed by hand in the comments — if an assertion and its comment
 * disagree, the comment is the spec and the code is wrong.
 */

import type { Bar } from '../core/types';
import { rangeBreakoutStrategy, runBacktest, type StrategyContext } from './backtest';
import { ZERO_COSTS } from './paper';

const T0 = Date.UTC(2026, 0, 5, 0, 0, 0); // Mon 2026-01-05 00:00 UTC
const H = 3_600_000;

function bar(i: number, h: number, l: number, c: number): Bar {
  return { t: T0 + i * H, o: c, h, l, c, v: 1000 };
}

/** The flat range bar used throughout: high 101, low 99, close 100. */
function rangeBar(i: number): Bar {
  return bar(i, 101, 99, 100);
}

/*
 * Breakout fixture (hourly bars, zero costs, default strategy params:
 * lookback 20, exitLookback 10, no shorts, no SL/TP -> size = default 1):
 *
 *   idx 0..29   range bars: h 101 / l 99 / c 100.
 *               Closes of 100 never exceed the prior-20 highest high
 *               (101), so no entry is possible in the range.
 *   idx 30      h 103.5 / l 102 / c 103. The prior-20 window is
 *               idx 10..29, highest high 101; 103 > 101, so this is
 *               the FIRST breakout bar -> enter long at close 103.
 *   idx 31..40  run-up: closes 110,115,120,125,130,130,131,130,131,130
 *               with lows 109,114,119,124,129,128,129,128,129,128.
 *               No exit: every exit-channel window here still reaches
 *               back to a range bar (low 99) or to idx 30 (low 102),
 *               and every close is far above those lows.
 *   idx 41      h 110 / l 107 / c 108. The exit window is idx 31..40,
 *               whose lowest low is 109 (idx 31); 108 < 109 -> exit
 *               at close 108. P&L = (108 - 103) * 1 = +5.
 *   idx 42..44  h 109 / l 107 / c 108: flat again, but the prior-20
 *               highest high is now 132 (idx 37/39), so no re-entry.
 *
 * Expected: exactly 1 trade — long, entry idx 30 @ 103,
 * exit idx 41 @ 108, exitReason 'strategy-exit', pnl +5.
 */
function breakoutBars(): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < 30; i += 1) bars.push(rangeBar(i));
  bars.push(bar(30, 103.5, 102, 103));
  const runUp: [number, number, number][] = [
    // [h, l, c] for idx 31..40
    [111, 109, 110],
    [116, 114, 115],
    [121, 119, 120],
    [126, 124, 125],
    [131, 129, 130],
    [131, 128, 130],
    [132, 129, 131],
    [131, 128, 130],
    [132, 129, 131],
    [131, 128, 130],
  ];
  runUp.forEach(([h, l, c], k) => bars.push(bar(31 + k, h, l, c)));
  bars.push(bar(41, 110, 107, 108));
  bars.push(bar(42, 109, 107, 108));
  bars.push(bar(43, 109, 107, 108));
  bars.push(bar(44, 109, 107, 108));
  return bars;
}

const CONFIG = {
  symbol: 'BTC' as const,
  assetClass: 'crypto' as const,
  startingBalance: 10_000,
  costModel: ZERO_COSTS,
};

describe('rangeBreakoutStrategy via runBacktest', () => {
  it('enters on the first close above the prior-20 high and exits via the exit channel', () => {
    const bars = breakoutBars();
    const result = runBacktest(bars, rangeBreakoutStrategy({}), CONFIG);

    expect(result.trades).toHaveLength(1);
    const trade = result.trades[0]!;
    expect(trade.side).toBe('long');
    // Entry: idx 30 is the first bar whose close (103) exceeds the
    // highest high of the 20 bars before it (101, the range high).
    expect(trade.entryTime).toBe(bars[30]!.t);
    expect(trade.entryPrice).toBe(103);
    // Exit: idx 41 close 108 < lowest low of idx 31..40 (109).
    expect(trade.exitTime).toBe(bars[41]!.t);
    expect(trade.exitPrice).toBe(108);
    expect(trade.exitReason).toBe('strategy-exit');
    expect(trade.pnl).toBe(5);
    expect(result.summary.netPnl).toBe(5);
  });

  it('produces zero trades on a series that never breaks the channel', () => {
    const bars: Bar[] = [];
    for (let i = 0; i < 40; i += 1) bars.push(rangeBar(i));
    const result = runBacktest(bars, rangeBreakoutStrategy({}), CONFIG);
    expect(result.trades).toHaveLength(0);
    expect(result.summary.tradeCount).toBe(0);
    expect(result.summary.netPnl).toBe(0);
  });
});

describe('rangeBreakoutStrategy called directly', () => {
  const flatCtx = (bars: Bar[]): StrategyContext => ({
    bars,
    index: bars.length - 1,
    position: null,
    equity: 10_000,
    cash: 10_000,
  });

  it('returns null with exactly `lookback` bars — there is no bar before the window', () => {
    // 20 bars = the lookback itself; the channel needs 20 PRIOR bars
    // plus a current bar, i.e. 21 bars minimum.
    const bars: Bar[] = [];
    for (let i = 0; i < 20; i += 1) bars.push(rangeBar(i));
    expect(rangeBreakoutStrategy({})(flatCtx(bars))).toBeNull();
  });

  it('enters long on the 21st bar when its close breaks the prior-20 high', () => {
    const bars: Bar[] = [];
    for (let i = 0; i < 20; i += 1) bars.push(rangeBar(i));
    bars.push(bar(20, 103.5, 102, 103)); // close 103 > range high 101
    const decision = rangeBreakoutStrategy({})(flatCtx(bars));
    expect(decision?.enter?.side).toBe('long');
  });
});
