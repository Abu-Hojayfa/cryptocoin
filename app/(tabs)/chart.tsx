import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Dimensions, Pressable, Text, TextInput, View } from 'react-native';
import ViewShot from 'react-native-view-shot';

import { CandleChart } from '../../src/chart/CandleChart';
import { getSymbol, listSymbols } from '../../src/core/symbols';
import type { Timeframe } from '../../src/core/types';
import { useProviders } from '../../src/data/useProviders';
import { checkDailyLossLockout, sizeByRisk, unrealisedPnlNet } from '../../src/engine/paper';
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
  const openTrade = useStore((s) => s.openTrade);
  const closeTrade = useStore((s) => s.closeTrade);
  const applyBar = useStore((s) => s.applyBar);
  const candleOverride = useStore((s) => s.candleOverride);
  const colorBarsPrevClose = useStore((s) => s.colorBarsPrevClose);

  const info = getSymbol(symbolId);
  const [showEma, setShowEma] = useState(true);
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
    if (bars.length < 10) return;
    const a = bars[Math.floor(bars.length * 0.15)]!;
    const b = bars[Math.floor(bars.length * 0.85)]!;
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'trend', points: [{ t: a.t, price: a.l }, { t: b.t, price: b.h }], color: t.accent, createdAt: Date.now() });
  }
  function addZone() {
    if (bars.length < 10) return;
    const recent = bars.slice(-30);
    const hi = Math.max(...recent.map((b) => b.h));
    const a = recent[0]!, b = recent[recent.length - 1]!;
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'rect', points: [{ t: a.t, price: hi }, { t: b.t, price: hi * 0.995 }], color: t.accent, createdAt: Date.now() });
  }
  function addHLine() {
    if (!lastBar) return;
    addDrawing({ id: `d-${Date.now()}`, symbol: symbolId, type: 'hline', points: [{ t: lastBar.t, price: lastBar.c }], color: t.warning, createdAt: Date.now() });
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
            <Chip label={showEma ? 'EMA on' : 'EMA off'} active={showEma} theme={t} onPress={() => setShowEma(!showEma)} />
          </View>

          <ViewShot ref={shotRef} options={{ format: 'png', quality: 0.92 }}>
            <View style={{ backgroundColor: t.chartBg, borderRadius: 12, borderWidth: 1, borderColor: t.border, paddingVertical: 6 }}>
              <CandleChart
                bars={bars} theme={t} candleUp={candleUp} candleDown={candleDown}
                showBorders showWick colorBarsPrevClose={colorBarsPrevClose}
                drawings={myDrawings} showEma={showEma} width={WIDTH} height={290}
              />
            </View>
          </ViewShot>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 }}>
            <Chip label="↗ Trendline" active={false} theme={t} onPress={addTrend} />
            <Chip label="▭ Zone" active={false} theme={t} onPress={addZone} />
            <Chip label="— H-Line" active={false} theme={t} onPress={addHLine} />
            <Chip label="🗑 Clear drawings" active={false} theme={t} onPress={() => clearDrawings(symbolId)} />
            <Chip label="📸 Capture chart" active={false} theme={t} onPress={async () => { const uri = await captureChart(); setNote(uri ? 'Chart captured — it will attach to your next closed trade on this symbol from the ticket below.' : 'Capture failed on this device.'); if (uri && myPositions[0]) useStore.getState().setPendingShot(myPositions[0].id, uri); }} />
          </View>
          <Text style={{ color: t.textFaint, fontSize: 11.5, marginBottom: 8 }}>
            Drawings are anchored to time + price: switch timeframe and they stay in place. ({myDrawings.length} on this symbol)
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
