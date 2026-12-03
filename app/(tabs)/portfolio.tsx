import { useQueries } from '@tanstack/react-query';
import React, { useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';

import { getSymbol } from '../../src/core/symbols';
import { useProviders } from '../../src/data/useProviders';
import { accountEquity, checkDailyLossLockout } from '../../src/engine/paper';
import { useStore, useTheme } from '../../src/store/useStore';
import { ActionButton, Card, fmtMoney, fmtPrice, fmtSigned, inputStyle, Label, Screen, Sub, Title } from '../../src/ui/common';

export default function PortfolioScreen() {
  const t = useTheme();
  const providers = useProviders();
  const account = useStore((s) => s.account);
  const positions = useStore((s) => s.positions);
  const journal = useStore((s) => s.journal);
  const settings = useStore((s) => s.settings);
  const dayStartEquity = useStore((s) => s.dayStartEquity);
  const closeTrade = useStore((s) => s.closeTrade);
  const resetAccount = useStore((s) => s.resetAccount);
  const timeframe = useStore((s) => s.timeframe);
  const [exitPrices, setExitPrices] = useState<Record<string, string>>({});

  const quotes = useQueries({
    queries: positions.map((p) => ({
      queryKey: ['quote', p.symbol],
      queryFn: () => providers.byAssetClass[p.assetClass].getQuote(p.symbol),
      retry: 0, staleTime: 15_000,
    })),
  });
  const prices: Record<string, number> = {};
  positions.forEach((p, i) => { const q = quotes[i]?.data; if (q) prices[p.symbol] = q.price; });
  const equity = accountEquity(account, positions, prices);

  const today = new Date().toISOString().slice(0, 10);
  const todayPnl = journal.filter((j) => j.closedAt && new Date(j.closedAt).toISOString().slice(0, 10) === today).reduce((s, j) => s + (j.pnl ?? 0), 0);
  const lock = checkDailyLossLockout(todayPnl, { mode: 'percent', value: settings.dailyLossLimitPct }, dayStartEquity);
  const closed = journal.filter((j) => j.pnl !== undefined);
  const wins = closed.filter((j) => (j.pnl ?? 0) > 0).length;

  return (
    <Screen>
      <Title>Portfolio</Title>
      <Sub>Paper account — no real funds. Cash only moves when a trade closes; open positions are marked to the latest quote where one is available.</Sub>

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View><Label>EQUITY</Label><Text style={{ color: t.text, fontSize: 22, fontWeight: '800' }}>{fmtMoney(equity)}</Text></View>
          <View><Label>CASH</Label><Text style={{ color: t.text, fontSize: 22, fontWeight: '800' }}>{fmtMoney(account.cash)}</Text></View>
          <View><Label>TODAY</Label><Text style={{ color: todayPnl >= 0 ? t.up : t.down, fontSize: 22, fontWeight: '800' }}>{fmtSigned(todayPnl)}</Text></View>
        </View>
        <Text style={{ color: t.textSecondary, fontSize: 12.5, marginTop: 10 }}>
          Closed trades: {closed.length} · Win rate: {closed.length ? `${Math.round((wins / closed.length) * 100)}%` : '—'} · Daily loss limit: {settings.dailyLossLimitPct}% ({fmtMoney(lock.limitAmount)}){lock.locked ? ' · 🔒 LOCKED for new trades' : ` · ${fmtMoney(lock.remainingBuffer)} buffer left`}
        </Text>
      </Card>

      <Label>OPEN POSITIONS ({positions.length})</Label>
      {positions.length === 0 && <Card><Text style={{ color: t.textSecondary }}>None. Open one from the Chart tab — a stop-loss is required, size is calculated from your risk %.</Text></Card>}
      {positions.map((p, i) => {
        const info = getSymbol(p.symbol);
        const live = prices[p.symbol];
        const manual = parseFloat(exitPrices[p.id] ?? '');
        const exitPrice = live ?? (Number.isNaN(manual) ? undefined : manual);
        return (
          <Card key={p.id}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: t.text, fontWeight: '700', fontSize: 15 }}>{info?.display ?? p.symbol} · {p.side.toUpperCase()} {p.size.toFixed(4)}</Text>
              <Text style={{ color: t.textSecondary, fontSize: 12.5 }}>{new Date(p.openedAt).toLocaleString()}</Text>
            </View>
            <Text style={{ color: t.textSecondary, fontSize: 13, marginTop: 6, lineHeight: 19 }}>
              Entry {fmtPrice(p.rawEntryPrice, info?.precision ?? 2)}{p.stopLoss ? ` · SL ${fmtPrice(p.stopLoss, info?.precision ?? 2)}` : ''}{p.takeProfit ? ` · TP ${fmtPrice(p.takeProfit, info?.precision ?? 2)}` : ''}
              {live ? `\nLive ${fmtPrice(live, info?.precision ?? 2)}` : '\nNo live quote (needs provider key) — enter an exit price to close.'}
            </Text>
            {!live && (
              <TextInput value={exitPrices[p.id] ?? ''} onChangeText={(v) => setExitPrices({ ...exitPrices, [p.id]: v })} placeholder="Exit price" placeholderTextColor={t.textFaint} keyboardType="numeric" style={[inputStyle(t), { marginTop: 8 }]} />
            )}
            <View style={{ marginTop: 10 }}>
              <ActionButton label="Close position" color={t.accent} disabled={exitPrice === undefined} onPress={() => { if (exitPrice !== undefined) closeTrade(p.id, exitPrice, timeframe); }} />
            </View>
            {!!quotes[i]?.isError && <Text style={{ color: t.textFaint, fontSize: 11.5, marginTop: 6 }}>Quote unavailable for this symbol right now.</Text>}
          </Card>
        );
      })}

      <Pressable
        onPress={() => Alert.alert('Reset paper account?', 'Cash returns to $10,000 and open positions are cleared. Journal entries are kept.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Reset', style: 'destructive', onPress: resetAccount },
        ])}
        style={{ alignItems: 'center', padding: 12 }}
      >
        <Text style={{ color: t.down, fontWeight: '700' }}>Reset paper account</Text>
      </Pressable>
    </Screen>
  );
}
