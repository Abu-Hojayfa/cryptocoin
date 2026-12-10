import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Dimensions, Pressable, Text, TextInput, View } from 'react-native';
import ViewShot from 'react-native-view-shot';

import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import Svg, { Line as SvgLine, Polyline } from 'react-native-svg';

import { SkiaChart, type CrosshairInfo } from '../../src/chart/SkiaChart';
import { snapPoints } from '../../src/chart/snap';
import { getSymbol, listSymbols } from '../../src/core/symbols';
import type { Timeframe } from '../../src/core/types';
import { useProviders } from '../../src/data/useProviders';
import { checkDailyLossLockout, sizeByRisk, unrealisedPnlNet } from '../../src/engine/paper';
import { rsi as rsiSeries } from '../../src/indicators/indicators';
import { ensureNotificationPermission, fireLocalNotification } from '../../src/ui/notify';
import { DEFAULT_COSTS, useStore, useTheme, type Drawing } from '../../src/store/useStore';
import { ActionButton, Card, Chip, fmtMoney, fmtPrice, fmtSigned, inputStyle, Label, Screen, Sub, Title } from '../../src/ui/common';

const TFS: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
const WIDTH = Dimensions.get('window').width - 32;

export default function ChartScreen() {
  const t = useTheme();
  const providers = useProviders();
  const symbolId = useStore((s) => s.selectedSymbol);
  const timeframe = useStore((s) => s.timeframe);
  const setTimeframe = useStore((s) => s.setTimeframe);
  const selectSymbol = useStore((s) => s.selectSymbol);
  const account = useStore((s) => s.account);
  const positions = useStore((s) => s.positions);
  const journal = useStore((s) => s.journal);
  const settings = useStore((s) => s.settings);
  const dayStartEquity = useStore((s) => s.dayStartEquity);
  const drawings = useStore((s) => s.drawings);
  const addDrawing = useStore((s) => s.addDrawing);
  const clearDrawings = useStore((s) => s.clearDrawings);
  const undoDrawing = useStore((s) => s.undoDrawing);
  const redoDrawing = useStore((s) => s.redoDrawing);
  const canUndo = useStore((s) => s.drawingsPast.length > 0);
  const canRedo = useStore((s) => s.drawingsFuture.length > 0);
  const openTrade = useStore((s) => s.openTrade);
  const closeTrade = useStore((s) => s.closeTrade);
  const applyBar = useStore((s) => s.applyBar);
  const alerts = useStore((s) => s.alerts);
  const addAlert = useStore((s) => s.addAlert);
  const removeAlert = useStore((s) => s.removeAlert);
  const checkAlerts = useStore((s) => s.checkAlerts);
  const [alertPriceText, setAlertPriceText] = useState('');
  const [alertCond, setAlertCond] = useState<'above' | 'below'>('above');
  const candleOverride = useStore((s) => s.candleOverride);
  const colorBarsPrevClose = useStore((s) => s.colorBarsPrevClose);

  const info = getSymbol(symbolId);
  const [showEma, setShowEma] = useState(true);
  const [showBollinger, setShowBollinger] = useState(false);
  const [showVwap, setShowVwap] = useState(false);
  const [showRsi, setShowRsi] = useState(true);
  const [visibleCount, setVisibleCount] = useState(60);
  const [endOffset, setEndOffset] = useState(0);
  const [crossMode, setCrossMode] = useState(false);
  const [crosshair, setCrosshair] = useState<CrosshairInfo | null>(null);
  const [magnet, setMagnet] = useState(true);
  const [noteText, setNoteText] = useState('');
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [riskPct, setRiskPct] = useState(1);
  const [slText, setSlText] = useState('');
  const [tpText, setTpText] = useState('');
  const [note, setNote] = useState('');
  const shotRef = useRef<ViewShot>(null);
  // Last resolved bar timestamp per symbol+timeframe (a Map, so switching
  // symbol/timeframe never skips a bar that shares a timestamp).
  const appliedBars = useRef<Map<string, number>>(new Map());

  const barsQuery = useQuery({
    queryKey: ['bars', symbolId, timeframe, settings.alpacaKeyId ? 'a' : '', settings.twelveDataKey ? 't' : ''],
    queryFn: () => providers.byAssetClass[info!.assetClass].getBars(symbolId, timeframe, { limit: 120 }),
    enabled: !!info,
    retry: 0,
    refetchInterval: timeframe === '1m' || timeframe === '5m' ? 30_000 : 60_000,
  });
  const bars = barsQuery.data ?? [];
  const lastBar = bars[bars.length - 1];

  // Viewport: a window of `visibleCount` bars ending `endOffset` bars
  // before the latest. Drag scrolls history; in crosshair mode the same
  // drag moves the crosshair instead.
  const endIndex = Math.max(0, bars.length - 1 - endOffset);
  const startIndex = Math.max(0, endIndex - visibleCount + 1);
  const stepX = WIDTH / Math.max(1, endIndex - startIndex + 1);
  const viewRef = useRef({ startIndex: 0, endIndex: 0, stepX: 10, crossMode: false, maxOffset: 0 });
  viewRef.current = { startIndex, endIndex, stepX, crossMode, maxOffset: Math.max(0, bars.length - visibleCount) };
  const panStartOffset = useRef(0);

  useEffect(() => { setEndOffset(0); setCrosshair(null); }, [symbolId, timeframe]);

  function setCrossFromX(x: number) {
    const v = viewRef.current;
    // Clamp to the VISIBLE window so the readout always matches the drawn
    // crosshair (checker catch: the right edge used to land one bar past).
    const idx = Math.min(v.endIndex, Math.max(v.startIndex, v.startIndex + Math.floor(x / v.stepX)));
    const bar = bars[idx];
    if (bar) setCrosshair({ index: idx, bar });
  }
  const panGesture = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .onBegin(() => { panStartOffset.current = endOffset; })
    .onUpdate((e) => {
      if (viewRef.current.crossMode) { runOnJS(setCrossFromX)(e.x); return; }
      const shift = Math.round(e.translationX / viewRef.current.stepX);
      runOnJS(setEndOffset)(Math.min(viewRef.current.maxOffset, Math.max(0, panStartOffset.current + shift)));
    });
  // endOffset is read at gesture begin; the gesture object is stable enough.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visibleBars = bars.slice(startIndex, endIndex + 1);

  // Resolve SL/TP bar-by-bar (engine: stop-first inside a bar).
  // Only CLOSED bars are resolved — the final, still-forming bar is left
  // until it completes, so its final high/low is what gets checked. Every
  // closed bar newer than the last resolved one is applied in order, so
  // bars that arrived while the app was backgrounded are not skipped.
  const TF_MS: Record<Timeframe, number> = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000 };
  useEffect(() => {
    if (bars.length < 2) return;
    const key = `${symbolId}|${timeframe}`;
    const lastApplied = appliedBars.current.get(key) ?? 0;
    const closedBars = bars.slice(0, -1).filter((b) => b.t > lastApplied);
    const allLegs = [];
    for (const bar of closedBars) {
      const legs = applyBar(symbolId, bar, timeframe, bar.t + TF_MS[timeframe]);
      appliedBars.current.set(key, bar.t);
      allLegs.push(...legs);
    }
    if (allLegs.length > 0) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setNote(allLegs.map((l) => `Closed by ${l.exitReason}: ${fmtSigned(l.pnl)}`).join(' · '));
    }
    // TF_MS is a constant lookup; deps are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, symbolId, timeframe, applyBar]);

  // Price-alert watcher for the charted symbol (Markets watches the rest
  // of the crypto list). One-shot alerts: checkAlerts marks them triggered.
  // Keyed by symbol+timeframe+bar+close: re-checks when the forming bar's
  // close moves between polls (an intra-bar crossing is caught at the
  // poll where it happened, not the next bar) and never skips a check
  // after switching symbol/timeframe (checker catch).
  const lastAlertCheck = useRef('');
  useEffect(() => {
    if (!lastBar) return;
    const key = `${symbolId}|${timeframe}|${lastBar.t}|${lastBar.c}`;
    if (key === lastAlertCheck.current) return;
    lastAlertCheck.current = key;
    const hits = checkAlerts(symbolId, lastBar.c);
    for (const a of hits) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void fireLocalNotification(
        `Price alert — ${info?.display ?? symbolId}`,
        `${info?.display ?? ''} crossed ${a.condition} ${a.price} (now ${lastBar.c}).`,
      );
      setNote(`🔔 Alert triggered: ${info?.display} ${a.condition} ${a.price}`);
    }
  }, [lastBar, symbolId, checkAlerts, info]);

  const candleUp = { ...t.candleUp, ...(candleOverride?.up ?? {}) };
  const candleDown = { ...t.candleDown, ...(candleOverride?.down ?? {}) };
  const myDrawings = useMemo(() => drawings.filter((d) => d.symbol === symbolId), [drawings, symbolId]);
  const myPositions = positions.filter((p) => p.symbol === symbolId);

  const todayPnl = journal
    .filter((j) => j.closedAt && new Date(j.closedAt).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10))
    .reduce((sum, j) => sum + (j.pnl ?? 0), 0);
  const lock = checkDailyLossLockout(todayPnl, { mode: 'percent', value: settings.dailyLossLimitPct }, dayStartEquity);

  const lastPrice = lastBar?.c ?? 0;
  const sl = parseFloat(slText);
  const tp = parseFloat(tpText);
  const size = lastPrice && !Number.isNaN(sl) ? sizeByRisk(account.cash, riskPct, lastPrice, sl, 1) : 0;

  async function captureChart(): Promise<string | undefined> {
    try {
      const uri = await shotRef.current?.capture?.();
      return uri;
    } catch {
      return undefined;
    }
  }

  async function onOpen() {
    if (!info || !lastBar) return;
    if (lock.locked) { Alert.alert('Daily loss lockout', 'Your daily loss limit is hit. Opening new trades is locked until tomorrow — closing is always allowed.'); return; }
    if (Number.isNaN(sl) || size <= 0) { Alert.alert('Set a stop-loss', 'Paper trades in this app are sized by risk: enter a stop-loss so the size can be calculated.'); return; }
    const pos = openTrade({
      symbol: symbolId, assetClass: info.assetClass, side, size,
      price: lastPrice, stopLoss: sl,
      takeProfit: Number.isNaN(tp) ? undefined : tp,
      timeframe,
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setNote(`Opened ${side} ${pos.size.toFixed(4)} ${info.display} @ ${fmtPrice(lastPrice, info.precision)} · SL ${fmtPrice(sl, info.precision)}`);
  }

  async function onClose(positionId: string) {
    const uri = settings.autoScreenshotOnClose ? await captureChart() : undefined;
    const leg = closeTrade(positionId, lastPrice, timeframe, uri);
    if (leg) setNote(`Closed: ${fmtSigned(leg.pnl)}${leg.rMultiple !== null ? ` (${leg.rMultiple.toFixed(2)}R)` : ''}${uri ? ' · chart screenshot saved to journal' : ''}`);
  }

  function addTrend() {
    if (visibleBars.length < 6) return;
    const a = visibleBars[Math.floor(visibleBars.length * 0.15)]!;
    const b = visibleBars[Math.floor(visibleBars.length * 0.85)]!;
    const points = snapPoints(bars, [{ t: a.t, price: a.l }, { t: b.t, price: b.h }], magnet);
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'trend', points, color: t.accent, createdAt: Date.now() });
  }
  function addZone() {
    if (visibleBars.length < 6) return;
    const hi = Math.max(...visibleBars.map((b) => b.h));
    const a = visibleBars[0]!, b = visibleBars[visibleBars.length - 1]!;
    const points = snapPoints(bars, [{ t: a.t, price: hi }, { t: b.t, price: hi * 0.995 }], magnet);
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'rect', points, color: t.accent, createdAt: Date.now() });
  }
  function addHLine() {
    if (!lastBar) return;
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'hline', points: [{ t: lastBar.t, price: lastBar.c }], color: t.warning, createdAt: Date.now() });
  }
  function addFib() {
    if (visibleBars.length < 6) return;
    const loBar = visibleBars.reduce((m, b) => (b.l < m.l ? b : m), visibleBars[0]!);
    const hiBar = visibleBars.reduce((m, b) => (b.h > m.h ? b : m), visibleBars[0]!);
    const points = snapPoints(bars, [{ t: loBar.t, price: loBar.l }, { t: hiBar.t, price: hiBar.h }], magnet);
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'fib', points, color: t.accent, createdAt: Date.now() });
  }
  function addPositionTool() {
    if (!lastBar) return;
    const entry = lastBar.c;
    const stop = side === 'long' ? entry * 0.98 : entry * 1.02;
    const tp = side === 'long' ? entry * 1.04 : entry * 0.96;
    addDrawing({
      id: `d-${Date.now()}`, symbol: symbolId, type: 'position',
      points: [{ t: lastBar.t, price: entry }, { t: lastBar.t, price: stop }, { t: lastBar.t, price: tp }],
      color: t.accent, createdAt: Date.now(),
    });
    setNote('Position tool placed at the last close with a 2% stop / 4% target (1:2 R). Execute it below, or Undo and use the ticket for custom levels.');
  }
  function addTextNote() {
    if (!lastBar || !noteText.trim()) return;
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'text', points: [{ t: lastBar.t, price: lastBar.c }], color: t.warning, text: noteText.trim(), createdAt: Date.now() });
    setNoteText('');
  }

  const latestPositionTool = useMemo(() => {
    const d = [...myDrawings].reverse().find((x) => x.type === 'position' && x.points.length >= 3);
    if (!d) return null;
    const entry = d.points[0]!.price, stop = d.points[1]!.price, tp = d.points[2]!.price;
    // Validate BOTH levels: a valid long has stop below and target above
    // entry (short mirrored). Anything else is malformed — don't offer it.
    if (tp > entry && stop < entry) return { entry, stop, tp, side: 'long' as const };
    if (tp < entry && stop > entry) return { entry, stop, tp, side: 'short' as const };
    return null;
  }, [myDrawings]);

  function executePositionTool() {
    if (!info || !latestPositionTool) return;
    if (lock.locked) { Alert.alert('Daily loss lockout', 'New trades are locked until tomorrow — closing stays open.'); return; }
    const { entry, stop, tp, side: toolSide } = latestPositionTool;
    const sz = sizeByRisk(account.cash, riskPct, entry, stop, 1);
    if (sz <= 0) { Alert.alert('Cannot size', 'The position tool levels do not produce a valid size.'); return; }
    const doExecute = () => {
      const pos = openTrade({ symbol: symbolId, assetClass: info.assetClass, side: toolSide, size: sz, price: entry, stopLoss: stop, takeProfit: tp, timeframe });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setNote(`Position tool executed: ${toolSide} ${pos.size.toFixed(4)} ${info.display} @ ${fmtPrice(entry, info.precision)} · SL ${fmtPrice(stop, info.precision)} · TP ${fmtPrice(tp, info.precision)}`);
    };
    // The tool executes at its DRAWN entry — warn if the market has moved.
    if (lastBar && Math.abs(entry - lastBar.c) / lastBar.c > 0.005) {
      Alert.alert(
        'Price has moved',
        `This tool was drawn at ${fmtPrice(entry, info.precision)} but ${info.display} now trades at ${fmtPrice(lastBar.c, info.precision)}. Execute at the drawn entry anyway?`,
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Execute at drawn entry', onPress: doExecute }],
      );
      return;
    }
    doExecute();
  }

  if (!info) return <Screen><Title>Chart</Title><Sub>Select a symbol from Markets first.</Sub></Screen>;

  return (
    <Screen>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 4 }}>
        {listSymbols().slice(0, 14).map((s) => (
          <Chip key={s.id} label={s.display} active={s.id === symbolId} theme={t} onPress={() => selectSymbol(s.id)} />
        ))}
      </View>

      <Title>{info.display} <Text style={{ fontSize: 14, color: t.textSecondary }}>{info.name}</Text></Title>
      <Sub>
        {lastBar ? `Last ${fmtPrice(lastBar.c, info.precision)} · ${timeframe}` : barsQuery.isError ? 'No live data for this symbol.' : 'Loading…'}
      </Sub>

      {barsQuery.isError ? (
        <Card>
          <Text style={{ color: t.textSecondary, lineHeight: 19 }}>
            {(barsQuery.error as Error)?.message ?? 'Provider unavailable.'}
            {'\n'}Crypto works with no key (Binance). Stocks need Alpaca keys and FX/metals need a Twelve Data key — add them in Settings. Nothing is faked while data is missing.
          </Text>
        </Card>
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {TFS.map((tf) => <Chip key={tf} label={tf.toUpperCase()} active={tf === timeframe} theme={t} onPress={() => setTimeframe(tf)} />)}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <Chip label="EMA" active={showEma} theme={t} onPress={() => setShowEma(!showEma)} />
            <Chip label="Bollinger" active={showBollinger} theme={t} onPress={() => setShowBollinger(!showBollinger)} />
            <Chip label="VWAP" active={showVwap} theme={t} onPress={() => setShowVwap(!showVwap)} />
            <Chip label="RSI pane" active={showRsi} theme={t} onPress={() => setShowRsi(!showRsi)} />
            <Chip label={crossMode ? '✛ Crosshair' : '↔ Scroll'} active={crossMode} theme={t} onPress={() => { setCrossMode(!crossMode); setCrosshair(null); }} />
            <Chip label="− Zoom" active={false} theme={t} onPress={() => { const n = Math.min(120, visibleCount + 20); setVisibleCount(n); setEndOffset((o) => Math.min(o, Math.max(0, bars.length - n))); }} />
            <Chip label="+ Zoom" active={false} theme={t} onPress={() => setVisibleCount(Math.max(20, visibleCount - 20))} />
            {endOffset > 0 && <Chip label="⏩ Live" active={false} theme={t} onPress={() => setEndOffset(0)} />}
          </View>

          <ViewShot ref={shotRef} options={{ format: 'png', quality: 0.92 }}>
            <View style={{ backgroundColor: t.chartBg, borderRadius: 12, borderWidth: 1, borderColor: t.border, paddingVertical: 6 }}>
              <GestureDetector gesture={panGesture}>
                <View>
                  <SkiaChart
                    bars={bars} theme={t} candleUp={candleUp} candleDown={candleDown}
                    showBorders showWick colorBarsPrevClose={colorBarsPrevClose}
                    drawings={myDrawings}
                    indicators={{ ema: showEma, bollinger: showBollinger, vwap: showVwap }}
                    width={WIDTH} height={300}
                    startIndex={startIndex} endIndex={endIndex}
                    crosshairIndex={crosshair?.index ?? null}
                    onCrosshairData={setCrosshair}
                  />
                </View>
              </GestureDetector>
              {visibleBars.length > 0 && (
                <View pointerEvents="none" style={{ position: 'absolute', right: 6, top: 10, alignItems: 'flex-end' }}>
                  <Text style={{ color: t.textFaint, fontSize: 10 }}>{fmtPrice(Math.max(...visibleBars.map((b) => b.h)), info.precision)}</Text>
                  <Text style={{ color: t.textFaint, fontSize: 10, marginTop: 118 }}>{fmtPrice((Math.max(...visibleBars.map((b) => b.h)) + Math.min(...visibleBars.map((b) => b.l))) / 2, info.precision)}</Text>
                  <Text style={{ color: t.textFaint, fontSize: 10, marginTop: 118 }}>{fmtPrice(Math.min(...visibleBars.map((b) => b.l)), info.precision)}</Text>
                </View>
              )}
            </View>
          </ViewShot>

          {crosshair && (
            <Text style={{ color: t.textSecondary, fontSize: 12, marginTop: 6 }}>
              {new Date(crosshair.bar.t).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · O {fmtPrice(crosshair.bar.o, info.precision)} H {fmtPrice(crosshair.bar.h, info.precision)} L {fmtPrice(crosshair.bar.l, info.precision)} C {fmtPrice(crosshair.bar.c, info.precision)} · <Text style={{ color: crosshair.bar.c >= crosshair.bar.o ? t.up : t.down }}>{(((crosshair.bar.c - crosshair.bar.o) / crosshair.bar.o) * 100).toFixed(2)}%</Text>
            </Text>
          )}

          {showRsi && bars.length > 15 && <RsiPane bars={bars} startIndex={startIndex} endIndex={endIndex} theme={t} width={WIDTH} />}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 }}>
            <Chip label="↗ Trendline" active={false} theme={t} onPress={addTrend} />
            <Chip label="▭ Zone" active={false} theme={t} onPress={addZone} />
            <Chip label="— H-Line" active={false} theme={t} onPress={addHLine} />
            <Chip label="⌁ Fib" active={false} theme={t} onPress={addFib} />
            <Chip label="🎯 Position tool" active={false} theme={t} onPress={addPositionTool} />
            <Chip label={magnet ? '🧲 Magnet on' : 'Magnet off'} active={magnet} theme={t} onPress={() => setMagnet(!magnet)} />
            <Chip label="↩ Undo" active={false} theme={t} onPress={() => canUndo && undoDrawing()} />
            <Chip label="↪ Redo" active={false} theme={t} onPress={() => canRedo && redoDrawing()} />
            <Chip label="🗑 Clear" active={false} theme={t} onPress={() => clearDrawings(symbolId)} />
            <Chip label="📸 Capture" active={false} theme={t} onPress={async () => { const uri = await captureChart(); setNote(uri ? 'Chart captured — it will attach to your next closed trade on this symbol.' : 'Capture failed on this device.'); if (uri && myPositions[0]) useStore.getState().setPendingShot(myPositions[0].id, uri); }} />
          </View>
          {latestPositionTool && (
            <ActionButton label={`Execute position tool — ${latestPositionTool.side.toUpperCase()} @ ${fmtPrice(latestPositionTool.entry, info.precision)} · SL ${fmtPrice(latestPositionTool.stop, info.precision)} · TP ${fmtPrice(latestPositionTool.tp, info.precision)}`} color={t.accent} onPress={executePositionTool} />
          )}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <TextInput value={noteText} onChangeText={setNoteText} placeholder="Chart note…" placeholderTextColor={t.textFaint} style={[inputStyle(t), { flex: 1 }]} />
            <Pressable onPress={addTextNote} style={{ backgroundColor: t.raised, borderRadius: 10, paddingHorizontal: 14, justifyContent: 'center' }}>
              <Text style={{ color: t.text, fontWeight: '700', fontSize: 13 }}>Add note</Text>
            </Pressable>
          </View>
          {myDrawings.filter((d) => d.type === 'text').map((d) => (
            <Text key={d.id} style={{ color: t.textSecondary, fontSize: 12, marginTop: 4 }}>📌 {new Date(d.points[0]?.t ?? d.createdAt).toLocaleDateString('en-GB')} @ {fmtPrice(d.points[0]?.price ?? 0, info.precision)} — {d.text ?? ''}</Text>
          ))}
          <Text style={{ color: t.textFaint, fontSize: 11.5, marginBottom: 8 }}>
            Drag to scroll history (or switch to Crosshair and drag). Drawings anchor to time + price and survive timeframe switches{magnet ? '; magnet snaps anchors to candle O/H/L/C' : ''}. ({myDrawings.length} on this symbol)
          </Text>
        </>
      )}

      <Card>
        <Label>TRADE TICKET — PAPER ONLY</Label>
        {lock.locked && <Text style={{ color: t.down, fontWeight: '700', marginBottom: 8 }}>🔒 Daily loss lockout active ({fmtMoney(-lock.limitAmount)} limit). New trades locked; closing stays open.</Text>}
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
          <ActionButton label="BUY / LONG" color={t.up} onPress={() => setSide('long')} />
          <ActionButton label="SELL / SHORT" color={t.down} onPress={() => setSide('short')} />
        </View>
        <Text style={{ color: t.textSecondary, fontSize: 12.5, marginBottom: 8 }}>Direction: <Text style={{ color: side === 'long' ? t.up : t.down, fontWeight: '800' }}>{side.toUpperCase()}</Text> · costs ({DEFAULT_COSTS[info.assetClass].spreadBps} bps spread) are always charged.</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={slText} onChangeText={setSlText} placeholder={`Stop-loss (e.g. ${lastPrice ? fmtPrice(lastPrice * (side === 'long' ? 0.98 : 1.02), info.precision) : '—'})`} placeholderTextColor={t.textFaint} keyboardType="numeric" style={[inputStyle(t), { flex: 1 }]} />
          <TextInput value={tpText} onChangeText={setTpText} placeholder="Take-profit (optional)" placeholderTextColor={t.textFaint} keyboardType="numeric" style={[inputStyle(t), { flex: 1 }]} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 }}>
          {[0.5, 1, 2].map((r) => <Chip key={r} label={`Risk ${r}%`} active={riskPct === r} theme={t} onPress={() => setRiskPct(r)} />)}
        </View>
        <Text style={{ color: t.textSecondary, fontSize: 12.5, marginBottom: 10 }}>
          {size > 0 ? `Size by risk: ${size.toFixed(4)} units · risking ${fmtMoney((account.cash * riskPct) / 100)}` : 'Enter a stop-loss to calculate size by risk.'}
        </Text>
        <ActionButton label={`Open ${side} (paper)`} color={t.accent} onPress={onOpen} disabled={!lastBar || lock.locked} />
        {!!note && <Text style={{ color: t.text, fontSize: 12.5, marginTop: 10 }}>{note}</Text>}
      </Card>

      <Card>
        <Label>PRICE ALERTS — {info.display}</Label>
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
          <TextInput value={alertPriceText} onChangeText={setAlertPriceText} placeholder={lastBar ? `Price (now ${fmtPrice(lastBar.c, info.precision)})` : 'Price'} placeholderTextColor={t.textFaint} keyboardType="numeric" style={[inputStyle(t), { flex: 1 }]} />
          <Chip label="▲ Above" active={alertCond === 'above'} theme={t} onPress={() => setAlertCond('above')} />
          <Chip label="▼ Below" active={alertCond === 'below'} theme={t} onPress={() => setAlertCond('below')} />
        </View>
        <ActionButton
          label="Add alert"
          color={t.accent}
          onPress={async () => {
            const p = parseFloat(alertPriceText);
            if (Number.isNaN(p) || p <= 0) { Alert.alert('Enter a price', 'Type the price level to watch.'); return; }
            await ensureNotificationPermission();
            addAlert({ symbol: symbolId, condition: alertCond, price: p });
            setAlertPriceText('');
            setNote(`Alert set: ${info.display} ${alertCond} ${fmtPrice(p, info.precision)} — checked against live bars while the app is open.`);
          }}
        />
        {alerts.filter((a) => a.symbol === symbolId).length === 0 ? (
          <Text style={{ color: t.textFaint, fontSize: 12, marginTop: 8 }}>No alerts on this symbol. Alerts are one-shot and are checked while the app is open (live chart + Markets quotes).</Text>
        ) : alerts.filter((a) => a.symbol === symbolId).map((a) => (
          <View key={a.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <Text style={{ color: a.triggeredAt ? t.textFaint : t.text, fontSize: 13 }}>
              {a.condition === 'above' ? '▲' : '▼'} {fmtPrice(a.price, info.precision)}{a.triggeredAt ? ` · triggered ${new Date(a.triggeredAt).toLocaleTimeString('en-GB')}` : ' · watching'}
            </Text>
            <Pressable onPress={() => removeAlert(a.id)} style={{ backgroundColor: t.raised, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 }}>
              <Text style={{ color: t.text, fontSize: 12, fontWeight: '700' }}>Delete</Text>
            </Pressable>
          </View>
        ))}
      </Card>

      {myPositions.length > 0 && (
        <Card>
          <Label>OPEN ON THIS SYMBOL</Label>
          {myPositions.map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={{ color: t.text, fontSize: 13, flex: 1 }}>
                {p.side.toUpperCase()} {p.size.toFixed(4)} @ {fmtPrice(p.rawEntryPrice, info.precision)}
                {p.stopLoss ? ` · SL ${fmtPrice(p.stopLoss, info.precision)}` : ''}{p.takeProfit ? ` · TP ${fmtPrice(p.takeProfit, info.precision)}` : ''}
                {lastBar ? ` · ${fmtSigned(unrealisedPnlNet(p, lastBar.c))}` : ''}
              </Text>
              <Pressable onPress={() => onClose(p.id)} style={{ backgroundColor: t.raised, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 }}>
                <Text style={{ color: t.text, fontWeight: '700', fontSize: 12.5 }}>Close</Text>
              </Pressable>
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}

/** RSI(14) strip for the visible window — 0–100 scale, 30/70 guides. */
function RsiPane({ bars, startIndex, endIndex, theme, width }: {
  bars: import('../../src/core/types').Bar[];
  startIndex: number; endIndex: number;
  theme: ReturnType<typeof useTheme>; width: number;
}) {
  const values = rsiSeries(bars, 14);
  const slice = values.slice(startIndex, endIndex + 1);
  const h = 54;
  const step = width / Math.max(1, slice.length);
  const pts = slice
    .map((v, i) => (v === null ? null : `${(i * step + step / 2).toFixed(1)},${(h - (v / 100) * h).toFixed(1)}`))
    .filter((p): p is string => p !== null)
    .join(' ');
  const last = [...slice].reverse().find((v) => v !== null) ?? null;
  return (
    <View style={{ marginTop: 8, backgroundColor: theme.chartBg, borderRadius: 12, borderWidth: 1, borderColor: theme.border, paddingVertical: 4 }}>
      <Text style={{ color: theme.textFaint, fontSize: 10.5, marginLeft: 8 }}>RSI(14){last !== null ? ` · ${last.toFixed(1)}` : ''}</Text>
      <Svg width={width} height={h}>
        <SvgLine x1={0} x2={width} y1={h - 0.7 * h} y2={h - 0.7 * h} stroke={theme.border} strokeDasharray="4 4" />
        <SvgLine x1={0} x2={width} y1={h - 0.3 * h} y2={h - 0.3 * h} stroke={theme.border} strokeDasharray="4 4" />
        {pts && <Polyline points={pts} fill="none" stroke={theme.accent} strokeWidth={1.4} />}
      </Svg>
    </View>
  );
}
