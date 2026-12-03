/**
 * Indicator tests with hand-computed fixtures (SPEC.md §14).
 * Jest-style globals (describe/it/expect) — no jest imports, per build setup.
 */

import type { Bar } from '../core/types';
import { atr, bollinger, ema, macd, rsi, sma, vwap } from './indicators';

/** Build flat bars from closes: o=h=l=c=close, v=100, 1-minute spacing. */
function barsFromCloses(closes: number[]): Bar[] {
  return closes.map((c, i) => ({ t: i * 60_000, o: c, h: c, l: c, c, v: 100 }));
}

describe('sma', () => {
  it('matches a hand-computed fixture', () => {
    // closes 1,2,3,4,5 — period 3: (1+2+3)/3=2, (2+3+4)/3=3, (3+4+5)/3=4
    expect(sma(barsFromCloses([1, 2, 3, 4, 5]), 3)).toEqual([null, null, 2, 3, 4]);
  });

  it('returns all nulls when the input is shorter than the period', () => {
    expect(sma(barsFromCloses([1, 2]), 3)).toEqual([null, null]);
    expect(sma([], 3)).toEqual([]);
  });
});

describe('ema', () => {
  it('matches a hand-computed fixture (SMA seed, k = 2/(n+1))', () => {
    // period 3, closes 1,2,3,4,5: seed = SMA(1,2,3) = 2 at index 2;
    // k = 0.5 → idx3: 2 + 0.5*(4-2) = 3; idx4: 3 + 0.5*(5-3) = 4
    expect(ema(barsFromCloses([1, 2, 3, 4, 5]), 3)).toEqual([null, null, 2, 3, 4]);
  });

  it('is constant for a constant series', () => {
    const out = ema(barsFromCloses([10, 10, 10, 10]), 2);
    expect(out[1]).toBe(10);
    expect(out[3]).toBe(10);
  });
});

describe('rsi (Wilder)', () => {
  it('is 100 for a monotonically rising series', () => {
    const out = rsi(barsFromCloses([1, 2, 3, 4, 5, 6]), 3);
    expect(out[0]).toBeNull();
    expect(out[2]).toBeNull(); // first value is at index = period
    expect(out[3]).toBe(100);
    expect(out[4]).toBe(100);
    expect(out[5]).toBe(100);
  });

  it('matches hand-computed Wilder smoothing on an alternating series', () => {
    // closes 10,11,10,11,10,11 — period 2. Changes: +1,-1,+1,-1,+1.
    // idx2: avgGain=0.5, avgLoss=0.5 → RSI 50
    // idx3: avgGain=(0.5+1)/2=0.75, avgLoss=(0.5+0)/2=0.25 → RS 3 → RSI 75
    // idx4: avgGain=0.375, avgLoss=0.625 → RS 0.6 → RSI 37.5
    // idx5: avgGain=0.6875, avgLoss=0.3125 → RS 2.2 → RSI 68.75
    const out = rsi(barsFromCloses([10, 11, 10, 11, 10, 11]), 2);
    expect(out[2]).toBeCloseTo(50, 10);
    expect(out[3]).toBeCloseTo(75, 10);
    expect(out[4]).toBeCloseTo(37.5, 10);
    expect(out[5]).toBeCloseTo(68.75, 10);
  });

  it('is 50 for a flat series and all-null for short inputs', () => {
    const flat = rsi(barsFromCloses([5, 5, 5, 5]), 2);
    expect(flat[2]).toBe(50);
    expect(rsi(barsFromCloses([1, 2, 3]), 14)).toEqual([null, null, null]);
  });
});

describe('macd / bollinger / atr / vwap (smoke + known-value fixtures)', () => {
  it('macd of a constant series is 0 once defined', () => {
    const bars = barsFromCloses(new Array<number>(40).fill(10));
    const out = macd(bars);
    expect(out.macd[25]).toBeCloseTo(0, 10);
    expect(out.signal[39]).toBeCloseTo(0, 10);
    expect(out.histogram[39]).toBeCloseTo(0, 10);
  });

  it('bollinger bands collapse onto the price for a constant series', () => {
    const bars = barsFromCloses(new Array<number>(25).fill(10));
    const out = bollinger(bars, 20, 2);
    expect(out.middle[19]).toBe(10);
    expect(out.upper[19]).toBe(10);
    expect(out.lower[19]).toBe(10);
  });

  it('atr equals the constant true range for evenly-ranged bars', () => {
    // Every bar: high = close+0.5, low = close-0.5, closes step by 1 →
    // TR = max(1, |h-prevC|, |l-prevC|) = max(1, 0.5, 1.5) = 1.5 each bar.
    const bars: Bar[] = [10, 11, 12, 13].map((c, i) => ({
      t: i * 60_000, o: c, h: c + 0.5, l: c - 0.5, c, v: 100,
    }));
    const out = atr(bars, 2);
    expect(out[2]).toBeCloseTo(1.5, 10);
    expect(out[3]).toBeCloseTo(1.5, 10);
  });

  it('vwap is the cumulative volume-weighted typical price', () => {
    const bars: Bar[] = [
      { t: 0, o: 10, h: 10, l: 10, c: 10, v: 100 },      // typical 10
      { t: 60_000, o: 20, h: 20, l: 20, c: 20, v: 100 }, // typical 20 → (1000+2000)/200 = 15
    ];
    expect(vwap(bars)).toEqual([10, 15]);
  });
});

describe('robustness', () => {
  it('never emits NaN or Infinity, even with poisoned inputs', () => {
    const bars = barsFromCloses([1, 2, NaN, 4, 5, 6, 7, 8]);
    for (const series of [sma(bars, 3), ema(bars, 3), rsi(bars, 3), vwap(bars)]) {
      for (const v of series) {
        expect(v === null || Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('treats a non-positive period as all nulls', () => {
    const bars = barsFromCloses([1, 2, 3]);
    expect(sma(bars, 0)).toEqual([null, null, null]);
    expect(ema(bars, -2)).toEqual([null, null, null]);
  });
});
