import type { Bar } from '../core/types';
import { biasForBars, biasScore, overallBias, type TimeframeBias } from './bias';

/**
 * Hand-computed expectations.
 *
 * EMA and RSI here run on close only, so the fixtures are built from
 * close series and o/h/l are just derived around them.
 *
 * RISING (closes 100, 101, ..., 179 over 80 bars):
 *   Every close-to-close change is +1, so Wilder RSI has gains only
 *   and RSI = 100 (>= 50). EMA(20) weights recent (higher) closes more
 *   than EMA(50), and both are seeded from early lower closes, so the
 *   faster EMA sits strictly above the slower one: EMA20 > EMA50.
 *   Both conditions agree -> bullish.
 *
 * FALLING (closes 200, 199, ..., 121 over 80 bars):
 *   Mirror image: losses only -> RSI = 0 (< 50), EMA20 < EMA50
 *   -> bearish.
 *
 * FLAT (closes all 100 over 80 bars):
 *   EMA(20) = EMA(50) = 100 exactly (every seed and update is 100),
 *   so neither EMA inequality holds. RSI with no gains and no losses
 *   is defined as 50 by the indicator, which alone is not enough.
 *   Mixed/absent conditions -> neutral (NOT unknown: 80 >= 55 bars
 *   and all three indicator values are non-null).
 *
 * SHORT (10 bars): 10 < 55-bar floor -> unknown, all values null.
 */

function barsFromCloses(closes: readonly number[]): Bar[] {
  return closes.map((c, i) => {
    const o = i === 0 ? c : (closes[i - 1] as number);
    return {
      t: 1_700_000_000_000 + i * 60_000,
      o,
      h: Math.max(o, c),
      l: Math.min(o, c),
      c,
      v: 1,
    };
  });
}

function risingBars(n: number): Bar[] {
  return barsFromCloses(Array.from({ length: n }, (_, i) => 100 + i));
}

function fallingBars(n: number): Bar[] {
  return barsFromCloses(Array.from({ length: n }, (_, i) => 200 - i));
}

function flatBars(n: number): Bar[] {
  return barsFromCloses(Array.from({ length: n }, () => 100));
}

function tb(bias: TimeframeBias['bias']): TimeframeBias {
  return { bias, emaFast: null, emaSlow: null, rsi: null };
}

describe('biasForBars', () => {
  it('calls a steadily rising 80-bar series bullish', () => {
    const r = biasForBars(risingBars(80));
    expect(r.bias).toBe('bullish');
    expect(r.emaFast).not.toBeNull();
    expect(r.emaSlow).not.toBeNull();
    expect(r.emaFast as number).toBeGreaterThan(r.emaSlow as number);
    expect(r.rsi).toBeCloseTo(100, 6);
  });

  it('calls a steadily falling 80-bar series bearish', () => {
    const r = biasForBars(fallingBars(80));
    expect(r.bias).toBe('bearish');
    expect(r.emaFast as number).toBeLessThan(r.emaSlow as number);
    expect(r.rsi).toBeCloseTo(0, 6);
  });

  it('calls a flat 80-bar series neutral (EMAs exactly equal, RSI 50)', () => {
    const r = biasForBars(flatBars(80));
    expect(r.bias).toBe('neutral');
    expect(r.emaFast).toBeCloseTo(100, 8);
    expect(r.emaSlow).toBeCloseTo(100, 8);
    expect(r.rsi).toBeCloseTo(50, 8);
  });

  it('returns unknown with null values for a 10-bar series', () => {
    const r = biasForBars(risingBars(10));
    expect(r.bias).toBe('unknown');
    expect(r.emaFast).toBeNull();
    expect(r.emaSlow).toBeNull();
    expect(r.rsi).toBeNull();
  });

  it('returns unknown just below the 55-bar floor', () => {
    expect(biasForBars(risingBars(54)).bias).toBe('unknown');
    expect(biasForBars(risingBars(55)).bias).toBe('bullish');
  });
});

describe('biasScore', () => {
  it('maps bullish +1, bearish -1, neutral and unknown 0', () => {
    expect(biasScore('bullish')).toBe(1);
    expect(biasScore('bearish')).toBe(-1);
    expect(biasScore('neutral')).toBe(0);
    expect(biasScore('unknown')).toBe(0);
  });
});

describe('overallBias', () => {
  it('is bullish when the score sum reaches +2', () => {
    expect(
      overallBias({ '15m': tb('bullish'), '1h': tb('bullish'), '4h': tb('neutral') }),
    ).toBe('bullish');
  });

  it('is bearish when the score sum reaches -2', () => {
    expect(
      overallBias({ '15m': tb('bearish'), '1h': tb('bearish'), '4h': tb('neutral') }),
    ).toBe('bearish');
    // Two bearish against one bullish sums to -1: not enough margin.
    expect(
      overallBias({ '15m': tb('bearish'), '1h': tb('bearish'), '4h': tb('bullish') }),
    ).toBe('neutral');
  });

  it('is neutral when bullish and bearish cancel out', () => {
    expect(overallBias({ '15m': tb('bullish'), '1h': tb('bearish') })).toBe('neutral');
  });

  it('is neutral for a single bullish timeframe among neutrals (margin of 2 required)', () => {
    expect(
      overallBias({ '15m': tb('bullish'), '1h': tb('neutral'), '4h': tb('unknown') }),
    ).toBe('neutral');
  });

  it('is unknown when every timeframe is unknown, and for an empty board', () => {
    expect(overallBias({ '15m': tb('unknown'), '1h': tb('unknown') })).toBe('unknown');
    expect(overallBias({})).toBe('unknown');
  });
});
