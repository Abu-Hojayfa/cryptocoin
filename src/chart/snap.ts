import type { Bar } from '../core/types';

/**
 * Magnet snapping (SPEC §7): snap a price to the nearest candle
 * open/high/low/close within `thresholdPct` of the price range.
 * Returns the original price when nothing is close enough.
 */
export function snapPrice(bars: readonly Bar[], price: number, thresholdPct = 0.35): number {
  if (bars.length === 0) return price;
  let min = Infinity, max = -Infinity;
  for (const b of bars) { min = Math.min(min, b.l); max = Math.max(max, b.h); }
  const threshold = ((max - min) * thresholdPct) / 100;
  if (threshold <= 0) return price;
  let best = price;
  let bestDist = threshold;
  for (const b of bars) {
    for (const candidate of [b.o, b.h, b.l, b.c]) {
      const d = Math.abs(candidate - price);
      if (d < bestDist) { bestDist = d; best = candidate; }
    }
  }
  return best;
}

/** Snap every point of a drawing's price list (times are untouched). */
export function snapPoints(
  bars: readonly Bar[],
  points: { t: number; price: number }[],
  enabled: boolean,
): { t: number; price: number }[] {
  if (!enabled) return points;
  return points.map((p) => ({ ...p, price: snapPrice(bars, p.price) }));
}
