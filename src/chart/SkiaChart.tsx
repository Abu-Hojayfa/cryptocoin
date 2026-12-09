import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  Line,
  Path,
  Rect,
  Skia,
  type SkPath,
} from '@shopify/react-native-skia';
import React, { useEffect, useMemo } from 'react';

import type { Bar } from '../core/types';
import { bollinger, ema, vwap } from '../indicators/indicators';
import type { Drawing } from '../store/useStore';
import type { CandleColors, ThemeTokens } from '../theme/shades';

export interface CrosshairInfo {
  index: number;
  bar: Bar;
}

interface Props {
  bars: Bar[];
  theme: ThemeTokens;
  candleUp: CandleColors;
  candleDown: CandleColors;
  showBorders: boolean;
  showWick: boolean;
  colorBarsPrevClose: boolean;
  drawings: Drawing[];
  indicators: { ema: boolean; bollinger: boolean; vwap: boolean };
  width: number;
  height?: number;
  /** First visible bar index (inclusive). The caller owns pan/zoom state. */
  startIndex: number;
  /** Last visible bar index (inclusive). */
  endIndex: number;
  /** Absolute bar index under the crosshair, or null for no crosshair. */
  crosshairIndex: number | null;
  onCrosshairData?: (info: CrosshairInfo | null) => void;
}

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/**
 * Phase-2 Skia candle renderer (succeeds the SVG alpha in CandleChart.tsx).
 *
 * - Only bars[startIndex..endIndex] are drawn; the caller owns the window
 *   (pan/zoom gestures live outside this component).
 * - Drawings are anchored to time+price with the SAME fractional bar-index
 *   interpolation as the alpha renderer: a drawing timestamp maps to a
 *   fractional index between the two surrounding bars, never to linear
 *   wall-clock time, so drawings stay glued to their candles across market
 *   gaps (weekends, missing bars). Off-range times clamp to the edges.
 * - No Skia text: price/time axis labels and 'text' drawing labels are the
 *   caller's RN overlay. A 'text' drawing is drawn here as a marker dot
 *   only; the caller positions its label at the same anchor.
 * - Colours are passed straight through as CSS strings (hex or hsl()) —
 *   Skia accepts both; nothing is parsed here.
 */
export function SkiaChart({
  bars,
  theme,
  candleUp,
  candleDown,
  showBorders,
  showWick,
  colorBarsPrevClose,
  drawings,
  indicators,
  width,
  height = 280,
  startIndex,
  endIndex,
  crosshairIndex,
  onCrosshairData,
}: Props) {
  const volH = 36;
  const priceH = height - volH - 18;

  // Report the crosshair bar to the caller's OHLC readout overlay.
  useEffect(() => {
    if (!onCrosshairData) return;
    if (crosshairIndex === null) {
      onCrosshairData(null);
      return;
    }
    const bar = bars[crosshairIndex];
    onCrosshairData(bar ? { index: crosshairIndex, bar } : null);
  }, [crosshairIndex, bars, onCrosshairData]);

  const model = useMemo(() => {
    if (bars.length === 0 || width <= 0 || priceH <= 0) return null;

    const start = Math.max(0, Math.min(startIndex, bars.length - 1));
    const end = Math.max(start, Math.min(endIndex, bars.length - 1));
    const count = end - start + 1;
    const firstT = bars[start]!.t;
    const lastT = bars[end]!.t;

    let min = Infinity;
    let max = -Infinity;
    let maxV = 0;
    for (let i = start; i <= end; i++) {
      const b = bars[i]!;
      min = Math.min(min, b.l);
      max = Math.max(max, b.h);
      maxV = Math.max(maxV, b.v);
    }
    // The price scale also fits drawing points inside the visible time range.
    for (const d of drawings) {
      for (const p of d.points) {
        if (p.t >= firstT && p.t <= lastT) {
          min = Math.min(min, p.price);
          max = Math.max(max, p.price);
        }
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    const pad = (max - min) * 0.06 || 1;
    min -= pad;
    max += pad;

    const stepX = width / count;
    /** Screen x for an absolute (possibly fractional) bar index. */
    const xAtIndex = (idx: number) => (idx - start) * stepX + stepX / 2;
    const x = (i: number) => xAtIndex(i);
    /**
     * Fractional bar index for a timestamp: binary search over the full
     * series, interpolated between the surrounding bars, clamped to the
     * series edges — identical anchoring to the alpha renderer.
     */
    const indexForTime = (t: number): number => {
      if (t <= bars[0]!.t) return 0;
      if (t >= bars[bars.length - 1]!.t) return bars.length - 1;
      let lo = 0;
      let hi = bars.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (bars[mid]!.t <= t) lo = mid;
        else hi = mid;
      }
      const span = bars[hi]!.t - bars[lo]!.t;
      const frac = span > 0 ? (t - bars[lo]!.t) / span : 0;
      return lo + frac;
    };
    /** Screen x for a drawing timestamp, clamped to the canvas edges. */
    const xForTime = (t: number) =>
      Math.max(0, Math.min(width, xAtIndex(indexForTime(t))));
    const y = (price: number) =>
      priceH - ((price - min) / (max - min)) * priceH;

    /** Build a polyline path over the visible window; nulls break the line. */
    const seriesPath = (series: readonly (number | null)[]): SkPath | null => {
      let svg = '';
      let pen = false;
      for (let i = start; i <= end; i++) {
        const v = series[i];
        if (v === null || v === undefined || !Number.isFinite(v)) {
          pen = false;
          continue;
        }
        svg += `${pen ? 'L' : 'M'}${x(i).toFixed(2)} ${y(v).toFixed(2)} `;
        pen = true;
      }
      if (!svg) return null;
      return Skia.Path.MakeFromSVGString(svg.trim());
    };

    // Indicators are computed over the FULL series (warm-up correctness)
    // and only the visible window is drawn.
    const ema20 = indicators.ema ? seriesPath(ema(bars, 20)) : null;
    const ema50 = indicators.ema ? seriesPath(ema(bars, 50)) : null;
    const bb = indicators.bollinger ? bollinger(bars, 20, 2) : null;
    const bbUpper = bb ? seriesPath(bb.upper) : null;
    const bbMiddle = bb ? seriesPath(bb.middle) : null;
    const bbLower = bb ? seriesPath(bb.lower) : null;
    const vwapPath = indicators.vwap ? seriesPath(vwap(bars)) : null;

    return {
      start, end, stepX, maxV, x, xForTime, y,
      ema20, ema50, bbUpper, bbMiddle, bbLower, vwapPath,
    };
  }, [bars, drawings, width, priceH, startIndex, endIndex, indicators]);

  if (!model) {
    // Empty/degenerate input: hold the layout with a blank themed canvas.
    return (
      <Canvas style={{ width, height }}>
        <Rect x={0} y={0} width={width} height={height} color={theme.chartBg} />
      </Canvas>
    );
  }

  const { start, end, stepX, maxV, x, xForTime, y } = model;
  const bodyW = Math.max(1, stepX * 0.62);
  const lastVisible = bars[end]!;
  const gridLevels = [0.25, 0.5, 0.75];

  const crosshairBar =
    crosshairIndex !== null && crosshairIndex >= start && crosshairIndex <= end
      ? bars[crosshairIndex]
      : undefined;

  return (
    <Canvas style={{ width, height }}>
      <Rect x={0} y={0} width={width} height={height} color={theme.chartBg} />

      {/* grid (labels are the caller's RN overlay) */}
      {gridLevels.map((f) => (
        <Line
          key={f}
          p1={{ x: 0, y: priceH * f }}
          p2={{ x: width, y: priceH * f }}
          color={theme.grid}
          strokeWidth={1}
        />
      ))}

      {/* candles + volume */}
      <Group>
        {Array.from({ length: end - start + 1 }, (_, k) => {
          const i = start + k;
          const b = bars[i]!;
          const prev = bars[i - 1];
          const isUp = colorBarsPrevClose && prev ? b.c >= prev.c : b.c >= b.o;
          const col = isUp ? candleUp : candleDown;
          const cx = x(i);
          const yO = y(b.o);
          const yC = y(b.c);
          const bodyY = Math.min(yO, yC);
          const bodyH = Math.max(1.4, Math.abs(yC - yO));
          const volHgt = maxV > 0 ? (b.v / maxV) * volH : 0;
          return (
            <Group key={b.t}>
              {showWick && (
                <Line
                  p1={{ x: cx, y: y(b.h) }}
                  p2={{ x: cx, y: y(b.l) }}
                  color={col.wick}
                  strokeWidth={1.4}
                />
              )}
              {showBorders && (
                <Rect
                  x={cx - bodyW / 2 - 1}
                  y={bodyY - 1}
                  width={bodyW + 2}
                  height={bodyH + 2}
                  color={col.border}
                />
              )}
              <Rect
                x={cx - bodyW / 2}
                y={bodyY}
                width={bodyW}
                height={bodyH}
                color={col.body}
              />
              {volHgt > 0 && (
                <Rect
                  x={cx - bodyW / 2}
                  y={priceH + 6 + (volH - volHgt)}
                  width={bodyW}
                  height={volHgt}
                  color={isUp ? theme.volumeUp : theme.volumeDown}
                />
              )}
            </Group>
          );
        })}
      </Group>

      {/* indicators */}
      {model.ema20 && (
        <Path path={model.ema20} color={theme.accent} style="stroke" strokeWidth={1.4} />
      )}
      {model.ema50 && (
        <Path path={model.ema50} color={theme.warning} style="stroke" strokeWidth={1.4} />
      )}
      {model.bbUpper && (
        <Path path={model.bbUpper} color={theme.accent} style="stroke" strokeWidth={1} opacity={0.45} />
      )}
      {model.bbMiddle && (
        <Path path={model.bbMiddle} color={theme.accent} style="stroke" strokeWidth={1} opacity={0.3} />
      )}
      {model.bbLower && (
        <Path path={model.bbLower} color={theme.accent} style="stroke" strokeWidth={1} opacity={0.45} />
      )}
      {model.vwapPath && (
        <Path path={model.vwapPath} color={theme.equityLine} style="stroke" strokeWidth={1.2} opacity={0.8} />
      )}

      {/* last price line */}
      <Line
        p1={{ x: 0, y: y(lastVisible.c) }}
        p2={{ x: width, y: y(lastVisible.c) }}
        color={theme.crosshair}
        strokeWidth={1}
      >
        <DashPathEffect intervals={[4, 4]} />
      </Line>

      {/* drawings */}
      <Group>
        {drawings.map((d) => {
          const p0 = d.points[0];
          if (!p0) return null;

          if (d.type === 'hline') {
            const yy = y(p0.price);
            return (
              <Line
                key={d.id}
                p1={{ x: 0, y: yy }}
                p2={{ x: width, y: yy }}
                color={d.color}
                strokeWidth={1.6}
              />
            );
          }

          if (d.type === 'trend') {
            const p1 = d.points[1];
            if (!p1) return null;
            return (
              <Line
                key={d.id}
                p1={{ x: xForTime(p0.t), y: y(p0.price) }}
                p2={{ x: xForTime(p1.t), y: y(p1.price) }}
                color={d.color}
                strokeWidth={1.8}
              />
            );
          }

          if (d.type === 'rect') {
            const p1 = d.points[1];
            if (!p1) return null;
            const x1 = xForTime(p0.t);
            const x2 = xForTime(p1.t);
            const top = y(Math.max(p0.price, p1.price));
            const hgt = Math.abs(y(p0.price) - y(p1.price));
            return (
              <Group key={d.id}>
                <Rect
                  x={Math.min(x1, x2)}
                  y={top}
                  width={Math.abs(x2 - x1)}
                  height={hgt}
                  color={d.color}
                  opacity={0.22}
                />
                <Rect
                  x={Math.min(x1, x2)}
                  y={top}
                  width={Math.abs(x2 - x1)}
                  height={hgt}
                  color={d.color}
                  style="stroke"
                  strokeWidth={1}
                />
              </Group>
            );
          }

          if (d.type === 'fib') {
            const p1 = d.points[1];
            if (!p1) return null;
            const xa = xForTime(p0.t);
            const xb = xForTime(p1.t);
            const xFrom = Math.min(xa, xb);
            const xTo = Math.max(xa, xb);
            // Degenerate time span: stretch the levels across the canvas.
            const from = xTo - xFrom < 1 ? 0 : xFrom;
            const to = xTo - xFrom < 1 ? width : xTo;
            return (
              <Group key={d.id}>
                <Line
                  p1={{ x: xa, y: y(p0.price) }}
                  p2={{ x: xb, y: y(p1.price) }}
                  color={d.color}
                  strokeWidth={1.2}
                  opacity={0.7}
                />
                {FIB_LEVELS.map((lvl) => {
                  const price = p0.price + (p1.price - p0.price) * lvl;
                  const yy = y(price);
                  const edge = lvl === 0 || lvl === 1;
                  return (
                    <Line
                      key={lvl}
                      p1={{ x: from, y: yy }}
                      p2={{ x: to, y: yy }}
                      color={d.color}
                      strokeWidth={edge ? 1.4 : 1}
                      opacity={edge ? 0.9 : 0.55}
                    />
                  );
                })}
              </Group>
            );
          }

          if (d.type === 'position') {
            // points[0] = entry, points[1] = stop, points[2] = take-profit
            // (stop/tp may be absent). Zones shade entry->stop with the
            // down colours and entry->tp with the up colours, whichever
            // side of entry they sit on (long or short both work).
            const stop = d.points[1];
            const tp = d.points[2];
            const ts = [p0.t, stop?.t, tp?.t].filter(
              (v): v is number => v !== undefined,
            );
            const xa = xForTime(Math.min(...ts));
            const xb = xForTime(Math.max(...ts));
            const xFrom = xb - xa < 1 ? 0 : xa;
            const xTo = xb - xa < 1 ? width : xb;
            const yEntry = y(p0.price);
            return (
              <Group key={d.id}>
                {stop && (
                  <Rect
                    x={xFrom}
                    y={y(Math.max(p0.price, stop.price))}
                    width={xTo - xFrom}
                    height={Math.abs(yEntry - y(stop.price))}
                    color={candleDown.body}
                    opacity={0.18}
                  />
                )}
                {tp && (
                  <Rect
                    x={xFrom}
                    y={y(Math.max(p0.price, tp.price))}
                    width={xTo - xFrom}
                    height={Math.abs(yEntry - y(tp.price))}
                    color={candleUp.body}
                    opacity={0.18}
                  />
                )}
                <Line
                  p1={{ x: xFrom, y: yEntry }}
                  p2={{ x: xTo, y: yEntry }}
                  color={d.color}
                  strokeWidth={1.6}
                />
                {stop && (
                  <Line
                    p1={{ x: xFrom, y: y(stop.price) }}
                    p2={{ x: xTo, y: y(stop.price) }}
                    color={candleDown.border}
                    strokeWidth={1.2}
                  />
                )}
                {tp && (
                  <Line
                    p1={{ x: xFrom, y: y(tp.price) }}
                    p2={{ x: xTo, y: y(tp.price) }}
                    color={candleUp.border}
                    strokeWidth={1.2}
                  />
                )}
              </Group>
            );
          }

          if (d.type === 'text') {
            // Marker only — the label text is rendered by the caller's RN
            // overlay at this same time/price anchor (no Skia fonts here).
            return (
              <Circle
                key={d.id}
                cx={xForTime(p0.t)}
                cy={y(p0.price)}
                r={3.5}
                color={d.color}
              />
            );
          }

          return null;
        })}
      </Group>

      {/* crosshair */}
      {crosshairBar && crosshairIndex !== null && (
        <Group>
          <Line
            p1={{ x: x(crosshairIndex), y: 0 }}
            p2={{ x: x(crosshairIndex), y: priceH }}
            color={theme.crosshair}
            strokeWidth={1}
          />
          <Line
            p1={{ x: 0, y: y(crosshairBar.c) }}
            p2={{ x: width, y: y(crosshairBar.c) }}
            color={theme.crosshair}
            strokeWidth={1}
          />
          <Circle
            cx={x(crosshairIndex)}
            cy={y(crosshairBar.c)}
            r={3.5}
            color={theme.crosshair}
          />
        </Group>
      )}
    </Canvas>
  );
}
