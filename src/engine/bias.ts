/**
 * Multi-timeframe bias board (SPEC.md §12).
 *
 * The bias rule is deliberately simple — it is a TREND FILTER for
 * at-a-glance confluence, not a signal to trade:
 *
 *   For one timeframe, take the last non-null EMA(20) and EMA(50) of
 *   close and the last non-null RSI(14):
 *     - bullish : EMA20 > EMA50 AND RSI >= 50
 *                 (short-term trend above the slower trend, and
 *                 momentum at or above its midline)
 *     - bearish : EMA20 < EMA50 AND RSI < 50
 *     - neutral : the two disagree, or the EMAs are exactly equal
 *                 (mixed signals — the honest answer is "no bias")
 *     - unknown : fewer than 55 bars, or any of the three indicator
 *                 values is null (not enough data to say anything)
 *
 *   55 bars is the floor because EMA(50) only seeds at bar 50 and a
 *   handful of post-seed values plus the RSI(14) warm-up should exist
 *   before a bias is quoted at all.
 *
 * Nothing here opens, sizes, or recommends a trade. It colours a board.
 */

import type { Bar } from '../core/types';
import { ema, rsi } from '../indicators/indicators';

export type Bias = 'bullish' | 'bearish' | 'neutral' | 'unknown';

export interface TimeframeBias {
  bias: Bias;
  /** Last non-null EMA(20) of close, or null when undefined. */
  emaFast: number | null;
  /** Last non-null EMA(50) of close, or null when undefined. */
  emaSlow: number | null;
  /** Last non-null RSI(14), or null when undefined. */
  rsi: number | null;
}

/** Minimum bars before any bias is quoted (see header). */
const MIN_BARS = 55;

function lastNonNull(series: readonly (number | null)[]): number | null {
  for (let i = series.length - 1; i >= 0; i--) {
    const v = series[i];
    if (v !== null && v !== undefined) return v;
  }
  return null;
}

/** Bias for a single timeframe's bars, per the rule in the header. */
export function biasForBars(bars: readonly Bar[]): TimeframeBias {
  if (bars.length < MIN_BARS) {
    return { bias: 'unknown', emaFast: null, emaSlow: null, rsi: null };
  }

  const emaFast = lastNonNull(ema(bars, 20));
  const emaSlow = lastNonNull(ema(bars, 50));
  const rsiValue = lastNonNull(rsi(bars, 14));

  if (emaFast === null || emaSlow === null || rsiValue === null) {
    return { bias: 'unknown', emaFast, emaSlow, rsi: rsiValue };
  }

  let bias: Bias = 'neutral';
  if (emaFast > emaSlow && rsiValue >= 50) bias = 'bullish';
  else if (emaFast < emaSlow && rsiValue < 50) bias = 'bearish';

  return { bias, emaFast, emaSlow, rsi: rsiValue };
}

/** Numeric score for aggregating biases: bullish +1, bearish -1, else 0. */
export function biasScore(b: Bias): number {
  if (b === 'bullish') return 1;
  if (b === 'bearish') return -1;
  return 0;
}

/**
 * Overall bias across timeframes, by majority score:
 *   sum of biasScore over all timeframes >=  2  -> bullish
 *   sum of biasScore over all timeframes <= -2  -> bearish
 *   every timeframe unknown (or no timeframes)  -> unknown
 *   anything else                               -> neutral
 *
 * Requiring a margin of 2 means a single bullish timeframe against a
 * field of neutrals does not get to call the whole board bullish.
 */
export function overallBias(perTf: Record<string, TimeframeBias>): Bias {
  const entries = Object.values(perTf);
  if (entries.length === 0 || entries.every((e) => e.bias === 'unknown')) {
    return 'unknown';
  }
  let sum = 0;
  for (const e of entries) sum += biasScore(e.bias);
  if (sum >= 2) return 'bullish';
  if (sum <= -2) return 'bearish';
  return 'neutral';
}
