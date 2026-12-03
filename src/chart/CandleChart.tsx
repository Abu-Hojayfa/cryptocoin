import React, { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import type { Bar } from '../core/types';
import { ema } from '../indicators/indicators';
import type { Drawing } from '../store/useStore';
import type { CandleColors, ThemeTokens } from '../theme/shades';

interface Props {
  bars: Bar[];
  theme: ThemeTokens;
  candleUp: CandleColors;
  candleDown: CandleColors;
  showBorders: boolean;
  showWick: boolean;
  colorBarsPrevClose: boolean;
  drawings: Drawing[];
  showEma: boolean;
  height?: number;
  width: number;
}

/**
 * Candle renderer (alpha: react-native-svg; the Skia renderer is the
 * Phase-2 performance pass — same props, same token inputs).
 * Drawings are anchored to time+price, so they land correctly on any
 * timeframe whose bars contain their timestamps.
 */
export function CandleChart({
  bars, theme, candleUp, candleDown, showBorders, showWick,
  colorBarsPrevClose, drawings, showEma, height = 280, width,
}: Props) {
  const volH = 36;
  const priceH = height - volH - 18;

  const model = useMemo(() => {
    if (bars.length === 0) return null;
    let min = Infinity, max = -Infinity, maxV = 0;
    for (const b of bars) { min = Math.min(min, b.l); max = Math.max(max, b.h); maxV = Math.max(maxV, b.v); }
    for (const d of drawings) for (const p of d.points) { min = Math.min(min, p.price); max = Math.max(max, p.price); }
    const pad = (max - min) * 0.06 || 1;
    min -= pad; max += pad;
    const stepX = width / bars.length;
    const x = (i: number) => i * stepX + stepX / 2;
    // Drawings anchor by fractional bar INDEX (interpolated between the
    // bars surrounding the timestamp), not linear wall-clock time — so a
    // drawing stays glued to its candles across market gaps (weekends,
    // missing bars). Times outside the visible range clamp to the edges.
    const xForTime = (t: number) => {
      if (t <= bars[0]!.t) return x(0);
      if (t >= bars[bars.length - 1]!.t) return x(bars.length - 1);
      let lo = 0, hi = bars.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (bars[mid]!.t <= t) lo = mid; else hi = mid; }
      const span = bars[hi]!.t - bars[lo]!.t;
      const frac = span > 0 ? (t - bars[lo]!.t) / span : 0;
      return x(lo + frac);
    };
    const y = (price: number) => priceH - ((price - min) / (max - min)) * priceH;
    const ema20 = showEma ? ema(bars, 20) : [];
    const ema50 = showEma ? ema(bars, 50) : [];
    const line = (series: (number | null)[]) =>
      series.map((v, i) => (v === null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' ');
    return { min, max, maxV, stepX, x, xForTime, y, emaLine20: line(ema20), emaLine50: line(ema50) };
  }, [bars, drawings, width, priceH, showEma]);

  if (!model || bars.length === 0) return <View style={{ height }} />;

  const last = bars[bars.length - 1]!;
  const gridLevels = [0.25, 0.5, 0.75];

  return (
    <Svg width={width} height={height}>
      {gridLevels.map((f) => (
        <React.Fragment key={f}>
          <Line x1={0} x2={width} y1={priceH * f} y2={priceH * f} stroke={theme.grid} strokeWidth={1} />
          <SvgText x={4} y={priceH * f - 3} fontSize={9} fill={theme.textFaint}>
            {(model.max - (model.max - model.min) * f).toFixed(2)}
          </SvgText>
        </React.Fragment>
      ))}

      {bars.map((b, i) => {
        const prev = bars[i - 1];
        const isUp = colorBarsPrevClose && prev ? b.c >= prev.c : b.c >= b.o;
        const col = isUp ? candleUp : candleDown;
        const cx = model.x(i);
        const bodyW = Math.max(1, model.stepX * 0.62);
        const yO = model.y(b.o), yC = model.y(b.c);
        return (
          <React.Fragment key={b.t}>
            {showWick && (
              <Line x1={cx} x2={cx} y1={model.y(b.h)} y2={model.y(b.l)} stroke={col.wick} strokeWidth={1.4} />
            )}
            <Rect
              x={cx - bodyW / 2} y={Math.min(yO, yC)} width={bodyW}
              height={Math.max(1.4, Math.abs(yC - yO))}
              fill={col.body} stroke={showBorders ? col.border : col.body} strokeWidth={1}
            />
            <Rect
              x={cx - bodyW / 2} y={priceH + 6 + (1 - (model.maxV ? b.v / model.maxV : 0)) * volH}
              width={bodyW} height={model.maxV ? (b.v / model.maxV) * volH : 0}
              fill={isUp ? theme.volumeUp : theme.volumeDown}
            />
          </React.Fragment>
        );
      })}

      {showEma && model.emaLine20 !== '' && (
        <Polyline points={model.emaLine20} fill="none" stroke={theme.accent} strokeWidth={1.4} />
      )}
      {showEma && model.emaLine50 !== '' && (
        <Polyline points={model.emaLine50} fill="none" stroke={theme.warning} strokeWidth={1.4} />
      )}

      {/* last price line */}
      <Line x1={0} x2={width} y1={model.y(last.c)} y2={model.y(last.c)} stroke={theme.crosshair} strokeDasharray="4 4" strokeWidth={1} />

      {drawings.map((d) => {
        if (d.type === 'hline' && d.points[0]) {
          const y = model.y(d.points[0].price);
          return <Line key={d.id} x1={0} x2={width} y1={y} y2={y} stroke={d.color} strokeWidth={1.6} />;
        }
        if (d.type === 'trend' && d.points.length >= 2) {
          const [a, b] = [d.points[0]!, d.points[1]!];
          return (
            <Line key={d.id} x1={model.xForTime(a.t)} y1={model.y(a.price)} x2={model.xForTime(b.t)} y2={model.y(b.price)} stroke={d.color} strokeWidth={1.8} />
          );
        }
        if (d.type === 'rect' && d.points.length >= 2) {
          const [a, b] = [d.points[0]!, d.points[1]!];
          const x1 = model.xForTime(a.t), x2 = model.xForTime(b.t);
          const y1 = model.y(Math.max(a.price, b.price)), y2 = model.y(Math.min(a.price, b.price));
          return <Rect key={d.id} x={Math.min(x1, x2)} y={y1} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)} fill={d.color} opacity={0.22} stroke={d.color} strokeWidth={1} />;
        }
        return null;
      })}
    </Svg>
  );
}
