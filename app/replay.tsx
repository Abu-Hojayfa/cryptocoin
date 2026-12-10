import { useQuery } from '@tanstack/react-query';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dimensions, Text, View } from 'react-native';

import { SkiaChart } from '../src/chart/SkiaChart';
import { getSymbol, listSymbols } from '../src/core/symbols';
import type { Bar, Timeframe } from '../src/core/types';
import { useProviders } from '../src/data/useProviders';
import {
  closePosition, createAccount, openPosition, processBar, sizeByRisk,
  type PaperAccount, type Position,
} from '../src/engine/paper';
import { DEFAULT_COSTS, useStore, useTheme } from '../src/store/useStore';
import { ActionButton, Card, Chip, fmtMoney, fmtPrice, fmtSigned, Label, Screen, Sub, Title } from '../src/ui/common';

const TFS: Timeframe[] = ['15m', '1h', '4h', '1d'];
const WIDTH = Dimensions.get('window').width - 32;
const START_BARS = 60;

interface ReplayTrade { side: string; pnl: number; r: number | null; reason: string }

/**
 * Replay / practice mode (SPEC §9): step through real history one bar at
 * a time with the future hidden, trade it with the same paper engine
 * (same costs, same stop-first rule), and get scored against buy & hold.
 * Runs on a throwaway account — the real paper account is untouched.
 */
export default function ReplayScreen() {
  const t = useTheme();
  const providers = useProviders();
  const settings = useStore((s) => s.settings);
  const candleOverride = useStore((s) => s.candleOverride);
  const colorBarsPrevClose = useStore((s) => s.colorBarsPrevClose);

  const [symbolId, setSymbolId] = useState(useStore.getState().selectedSymbol);
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const info = getSymbol(symbolId);

  const barsQuery = useQuery({
    queryKey: ['replay-bars', symbolId, timeframe, settings.alpacaKeyId ? 'a' : '', settings.twelveDataKey ? 't' : ''],
    queryFn: () => providers.byAssetClass[info!.assetClass].getBars(symbolId, timeframe, { limit: 300 }),
    enabled: !!info,
    retry: 0,
    staleTime: Infinity,
  });
  const allBars: Bar[] = useMemo(() => barsQuery.data ?? [], [barsQuery.data]);

  const [cursor, setCursor] = useState(START_BARS);
  const [playing, setPlaying] = useState(false);
  const [account, setAccount] = useState<PaperAccount>(() => createAccount(10_000));
  const [position, setPosition] = useState<Position | null>(null);
  const [trades, setTrades] = useState<ReplayTrade[]>([]);
  const [riskPct, setRiskPct] = useState(1);
  const [stopPct, setStopPct] = useState(2);
  const [log, setLog] = useState<string[]>([]);
  const posRef = useRef<Position | null>(null);
  posRef.current = position;
  const acctRef = useRef(account);
  acctRef.current = account;

  // Reset the session whenever a new series loads.
  useEffect(() => {
    setCursor(START_BARS); setPlaying(false);
    setAccount(createAccount(10_000)); setPosition(null); setTrades([]); setLog([]);
  }, [allBars]);

  const bar = allBars[cursor];
  const visible = useMemo(() => allBars.slice(0, cursor + 1), [allBars, cursor]);
  const finished = allBars.length > 0 && cursor >= allBars.length - 1;

  function step() {
    if (cursor >= allBars.length - 1) { setPlaying(false); return; }
    const next = allBars[cursor + 1]!;
    const pos = posRef.current;
    if (pos && info) {
      const result = processBar(pos, next);
      if (result.legs.length > 0) {
        let cash = acctRef.current.cash;
        const newTrades: ReplayTrade[] = [];
        for (const leg of result.legs) {
          cash += leg.pnl;
          newTrades.push({ side: pos.side, pnl: leg.pnl, r: leg.rMultiple, reason: leg.exitReason });
        }
        setAccount({ ...acctRef.current, cash });
        setTrades((tr) => [...tr, ...newTrades]);
        setLog((l) => [`${new Date(next.t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} — closed by ${result.legs.map((x) => x.exitReason).join(', ')}: ${fmtSigned(result.legs.reduce((s, x) => s + x.pnl, 0))}`, ...l].slice(0, 8));
      }
      setPosition(result.position); // null when the bar closed it fully
    }
    setCursor(cursor + 1);
  }

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => step(), 650);
    return () => clearInterval(id);
    // step reads refs for position/account; cursor drives progression.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, cursor, allBars]);

  function open(side: 'long' | 'short') {
    if (!info || !bar || position) return;
    const entry = bar.c;
    const stop = side === 'long' ? entry * (1 - stopPct / 100) : entry * (1 + stopPct / 100);
    const size = sizeByRisk(account.cash, riskPct, entry, stop, 1);
    if (size <= 0) return;
    const { position: pos } = openPosition(account, {
      id: `replay-${Date.now()}`, symbol: symbolId, assetClass: info.assetClass, side, size,
      price: entry, stopLoss: stop, costModel: DEFAULT_COSTS[info.assetClass], openedAt: bar.t,
    });
    setPosition(pos);
    setLog((l) => [`${side.toUpperCase()} ${size.toFixed(4)} @ ${fmtPrice(entry, info.precision)} · SL ${fmtPrice(stop, info.precision)}`, ...l].slice(0, 8));
  }

  function closeNow() {
    if (!info || !bar || !position) return;
    const { account: next, leg } = closePosition(account, position, bar.c, 'manual', bar.t);
    setAccount(next);
    setPosition(null);
    setTrades((tr) => [...tr, { side: position.side, pnl: leg.pnl, r: leg.rMultiple, reason: 'manual' }]);
    setLog((l) => [`Manual close @ ${fmtPrice(bar.c, info.precision)}: ${fmtSigned(leg.pnl)}`, ...l].slice(0, 8));
  }

  const startClose = allBars[START_BARS]?.c;
  const buyHold = startClose && bar ? 10_000 * (bar.c / startClose) : 10_000;
  const wins = trades.filter((x) => x.pnl > 0).length;

  if (!info) return <Screen><Title>Replay</Title><Sub>Pick a symbol first.</Sub></Screen>;

  return (
    <Screen>
      <Title>Replay — practice mode</Title>
      <Sub>History replays bar by bar with the future hidden. Same engine, same costs, throwaway $10,000 account.</Sub>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {listSymbols().filter((s) => s.assetClass === 'crypto').slice(0, 8).map((s) => (
          <Chip key={s.id} label={s.display} active={s.id === symbolId} theme={t} onPress={() => setSymbolId(s.id)} />
        ))}
        {TFS.map((tf) => <Chip key={tf} label={tf.toUpperCase()} active={tf === timeframe} theme={t} onPress={() => setTimeframe(tf)} />)}
      </View>

      {barsQuery.isError ? (
        <Card><Text style={{ color: t.textSecondary }}>{(barsQuery.error as Error)?.message ?? 'Could not load history.'}</Text></Card>
      ) : allBars.length <= START_BARS + 5 ? (
        <Card><Text style={{ color: t.textSecondary }}>Loading history… (replay starts with {START_BARS} warm-up bars visible)</Text></Card>
      ) : (
        <>
          <View style={{ backgroundColor: t.chartBg, borderRadius: 12, borderWidth: 1, borderColor: t.border, paddingVertical: 6 }}>
            <SkiaChart
              bars={visible} theme={t}
              candleUp={{ ...t.candleUp, ...(candleOverride?.up ?? {}) }}
              candleDown={{ ...t.candleDown, ...(candleOverride?.down ?? {}) }}
              showBorders showWick colorBarsPrevClose={colorBarsPrevClose}
              drawings={[]} indicators={{ ema: true, bollinger: false, vwap: false }}
              width={WIDTH} height={260}
              startIndex={Math.max(0, visible.length - 60)} endIndex={visible.length - 1}
              crosshairIndex={null}
            />
          </View>
          <Text style={{ color: t.textSecondary, fontSize: 12.5, marginTop: 6 }}>
            Bar {cursor + 1} of {allBars.length} · {bar ? new Date(bar.t).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''} · Close {bar ? fmtPrice(bar.c, info.precision) : '—'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <ActionButton label={playing ? '⏸ Pause' : '▶ Play'} color={t.accent} onPress={() => setPlaying(!playing)} />
            <ActionButton label="Step ⏭" color={t.raised} onPress={() => { setPlaying(false); step(); }} />
            <ActionButton label="↺ Restart" color={t.raised} onPress={() => { setPlaying(false); setCursor(START_BARS); setAccount(createAccount(10_000)); setPosition(null); setTrades([]); setLog([]); }} />
          </View>

          <Card>
            <Label>REPLAY ACCOUNT — {fmtMoney(account.cash)}{position ? ` · IN ${position.side.toUpperCase()} ${position.size.toFixed(4)} @ ${fmtPrice(position.rawEntryPrice, info.precision)} · SL ${position.stopLoss ? fmtPrice(position.stopLoss, info.precision) : '—'}` : ''}</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
              {[0.5, 1, 2].map((r) => <Chip key={r} label={`Risk ${r}%`} active={riskPct === r} theme={t} onPress={() => setRiskPct(r)} />)}
              {[1, 2, 3].map((s) => <Chip key={s} label={`Stop ${s}%`} active={stopPct === s} theme={t} onPress={() => setStopPct(s)} />)}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <ActionButton label="BUY / LONG" color={t.up} onPress={() => open('long')} disabled={!!position || finished} />
              <ActionButton label="SELL / SHORT" color={t.down} onPress={() => open('short')} disabled={!!position || finished} />
              <ActionButton label="Close" color={t.raised} onPress={closeNow} disabled={!position} />
            </View>
            {log.map((l, i) => <Text key={i} style={{ color: t.textSecondary, fontSize: 12, marginTop: 5 }}>{l}</Text>)}
          </Card>

          {finished && (
            <Card>
              <Label>SESSION COMPLETE</Label>
              <Text style={{ color: t.text, fontSize: 13.5, lineHeight: 21 }}>
                Final equity {fmtMoney(account.cash)} ({fmtSigned(account.cash - 10_000)}){'\n'}
                Buy &amp; hold over the same window: {fmtMoney(buyHold)} ({fmtSigned(buyHold - 10_000)}){'\n'}
                Trades: {trades.length} · Wins: {wins}{trades.length ? ` (${Math.round((wins / trades.length) * 100)}%)` : ''} · Total R: {trades.reduce((s, x) => s + (x.r ?? 0), 0).toFixed(2)}R{'\n'}
                {account.cash >= buyHold ? 'You beat buy & hold this session. One session proves nothing — run it again on another symbol.' : 'Buy & hold won this session. That is the honest benchmark most active trading fails to beat.'}
              </Text>
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}
