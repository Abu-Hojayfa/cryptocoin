/**
 * Technical indicators (SPEC.md §7) — pure functions over Bar[].
 *
 * Conventions:
 * - Every function returns arrays aligned 1:1 with the input bars:
 *   index i describes bar i, or null when the indicator is not yet
 *   defined there (warm-up period) or the inputs are unusable.
 * - Outputs never contain NaN/Infinity: non-finite bar values produce
 *   nulls for the affected window instead of poisoning the series.
 * - Prices used: close for sma/ema/rsi/macd/bollinger, typical price
 *   (h+l+c)/3 for vwap, true range over h/l/prev-close for atr.
 * - No lookahead: the value at index i uses only bars[0..i].
 */

import type { Bar } from '../core/types';

export type IndicatorSeries = (number | null)[];

function closes(bars: readonly Bar[]): number[] {
  return bars.map((b) => b.c);
}

function isValidPeriod(period: number): boolean {
  return Number.isFinite(period) && period >= 1 && Math.floor(period) === period;
}

function allNull(n: number): IndicatorSeries {
  return new Array<number | null>(n).fill(null);
}

function finiteWindow(values: readonly number[], from: number, to: number): boolean {
  for (let i = from; i <= to; i++) {
    if (!Number.isFinite(values[i])) return false;
  }
  return true;
}

/** Simple moving average of close, seeded at index period-1. */
export function sma(bars: readonly Bar[], period: number): IndicatorSeries {
  const n = bars.length;
  if (!isValidPeriod(period) || n === 0) return allNull(n);
  const c = closes(bars);
  const out = allNull(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Number.isFinite(c[i]) ? (c[i] as number) : 0;
    if (i >= period) sum -= Number.isFinite(c[i - period]) ? (c[i - period] as number) : 0;
    if (i >= period - 1 && finiteWindow(c, i - period + 1, i)) {
      out[i] = sum / period;
    }
  }
  return out;
}

/**
 * Exponential moving average of close. Seeded with the SMA of the first
 * `period` closes (at index period-1), then k = 2 / (period + 1).
 */
export function ema(bars: readonly Bar[], period: number): IndicatorSeries {
  const n = bars.length;
  if (!isValidPeriod(period) || n < period) return allNull(n);
  const c = closes(bars);
  const out = allNull(n);
  if (!finiteWindow(c, 0, period - 1)) {
    // A poisoned seed window means we cannot start; stay null until a
    // later full window of finite values exists, then seed there.
    for (let start = 1; start + period - 1 < n; start++) {
      if (finiteWindow(c, start, start + period - 1)) {
        let seed = 0;
        for (let i = start; i < start + period; i++) seed += c[i] as number;
        let prev = seed / period;
        const seedIdx = start + period - 1;
        out[seedIdx] = prev;
        const k = 2 / (period + 1);
        for (let i = seedIdx + 1; i < n; i++) {
          if (!Number.isFinite(c[i])) {
            out[i] = null;
            continue;
          }
          prev = (c[i] as number) * k + prev * (1 - k);
          out[i] = prev;
        }
        return out;
      }
    }
    return out;
  }
  let seed = 0;
  for (let i = 0; i < period; i++) seed += c[i] as number;
  let prev = seed / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < n; i++) {
    if (!Number.isFinite(c[i])) {
      out[i] = null;
      continue;
    }
    prev = (c[i] as number) * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Relative Strength Index (Wilder smoothing). First value at index
 * `period`, computed from the first `period` close-to-close changes;
 * 100 when there are only gains, 0 when only losses, 50 when flat.
 */
export function rsi(bars: readonly Bar[], period = 14): IndicatorSeries {
  const n = bars.length;
  if (!isValidPeriod(period) || n <= period) return allNull(n);
  const c = closes(bars);
  const out = allNull(n);

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = (c[i] as number) - (c[i - 1] as number);
    if (!Number.isFinite(diff)) return allNull(n);
    if (diff > 0) gainSum += diff;
    else lossSum -= diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = rsiFromAverages(avgGain, avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = (c[i] as number) - (c[i - 1] as number);
    if (!Number.isFinite(diff)) {
      out[i] = null;
      continue;
    }
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = rsiFromAverages(avgGain, avgLoss);
  }
  return out;
}

function rsiFromAverages(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  if (avgGain === 0) return 0;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export interface MacdResult {
  macd: IndicatorSeries;
  signal: IndicatorSeries;
  histogram: IndicatorSeries;
}

/**
 * MACD: ema(fast) − ema(slow), with an EMA signal line over the defined
 * MACD values and histogram = macd − signal. Defaults 12/26/9.
 */
export function macd(bars: readonly Bar[], fast = 12, slow = 26, signalPeriod = 9): MacdResult {
  const n = bars.length;
  const empty: MacdResult = { macd: allNull(n), signal: allNull(n), histogram: allNull(n) };
  if (!isValidPeriod(fast) || !isValidPeriod(slow) || !isValidPeriod(signalPeriod) || fast >= slow) {
    return empty;
  }
  const emaFast = ema(bars, fast);
  const emaSlow = ema(bars, slow);
  const macdLine: IndicatorSeries = new Array<number | null>(n).fill(null);
  for (let i = 0; i < n; i++) {
    const f = emaFast[i];
    const s = emaSlow[i];
    macdLine[i] = f !== null && f !== undefined && s !== null && s !== undefined ? f - s : null;
  }

  // Signal: EMA over the MACD line treated as a price series, seeded with
  // the SMA of the first `signalPeriod` defined MACD values.
  const signal: IndicatorSeries = allNull(n);
  const histogram: IndicatorSeries = allNull(n);
  const definedIdx: number[] = [];
  for (let i = 0; i < n; i++) if (macdLine[i] !== null) definedIdx.push(i);
  if (definedIdx.length >= signalPeriod) {
    const firstWindow = definedIdx.slice(0, signalPeriod);
    let seed = 0;
    for (const idx of firstWindow) seed += macdLine[idx] as number;
    let prev = seed / signalPeriod;
    const seedIdx = firstWindow[signalPeriod - 1] as number;
    signal[seedIdx] = prev;
    const k = 2 / (signalPeriod + 1);
    for (let i = seedIdx + 1; i < n; i++) {
      const m = macdLine[i];
      if (m === null || m === undefined) continue;
      prev = m * k + prev * (1 - k);
      signal[i] = prev;
    }
    for (let i = 0; i < n; i++) {
      const m = macdLine[i];
      const s = signal[i];
      histogram[i] = m !== null && m !== undefined && s !== null && s !== undefined ? m - s : null;
    }
  }
  return { macd: macdLine, signal, histogram };
}

export interface BollingerResult {
  middle: IndicatorSeries;
  upper: IndicatorSeries;
  lower: IndicatorSeries;
}

/** Bollinger Bands: SMA middle ± multiplier × population standard deviation. */
export function bollinger(bars: readonly Bar[], period = 20, multiplier = 2): BollingerResult {
  const n = bars.length;
  const middle = sma(bars, period);
  const upper = allNull(n);
  const lower = allNull(n);
  if (!isValidPeriod(period) || !Number.isFinite(multiplier)) {
    return { middle: allNull(n), upper, lower };
  }
  const c = closes(bars);
  for (let i = period - 1; i < n; i++) {
    const mid = middle[i];
    if (mid === null || mid === undefined || !finiteWindow(c, i - period + 1, i)) continue;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = (c[j] as number) - mid;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / period);
    upper[i] = mid + multiplier * sd;
    lower[i] = mid - multiplier * sd;
  }
  return { middle, upper, lower };
}

/**
 * Average True Range (Wilder smoothing). First value at index `period`
 * (average of the true ranges of bars 1..period).
 */
export function atr(bars: readonly Bar[], period = 14): IndicatorSeries {
  const n = bars.length;
  if (!isValidPeriod(period) || n <= period) return allNull(n);
  const out = allNull(n);
  const tr: number[] = new Array<number>(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    const h = bars[i]?.h;
    const l = bars[i]?.l;
    const prevClose = bars[i - 1]?.c;
    if (
      h === undefined || l === undefined || prevClose === undefined ||
      !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(prevClose)
    ) {
      continue;
    }
    tr[i] = Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) {
    if (!Number.isFinite(tr[i])) return allNull(n);
    sum += tr[i] as number;
  }
  let prev = sum / period;
  out[period] = prev;
  for (let i = period + 1; i < n; i++) {
    const v = tr[i];
    if (v === undefined || !Number.isFinite(v)) {
      out[i] = null;
      continue;
    }
    prev = (prev * (period - 1) + v) / period;
    out[i] = prev;
  }
  return out;
}

/**
 * Volume-Weighted Average Price over the whole input window (a session
 * VWAP when the caller passes one session of bars). Cumulative: index i
 * uses bars[0..i]. Bars with zero/invalid volume are skipped; the value
 * stays null until at least one usable bar has been seen.
 */
export function vwap(bars: readonly Bar[]): IndicatorSeries {
  const n = bars.length;
  const out = allNull(n);
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (b && Number.isFinite(b.h) && Number.isFinite(b.l) && Number.isFinite(b.c) && Number.isFinite(b.v) && b.v > 0) {
      const typical = (b.h + b.l + b.c) / 3;
      cumPV += typical * b.v;
      cumV += b.v;
    }
    out[i] = cumV > 0 ? cumPV / cumV : null;
  }
  return out;
}
