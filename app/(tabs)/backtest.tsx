import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { getSymbol, listSymbols } from '../../src/core/symbols';
import type { Timeframe } from '../../src/core/types';
import { useProviders } from '../../src/data/useProviders';
import { maCrossoverStrategy, rangeBreakoutStrategy, rsiMeanReversionStrategy, runBacktest, type BacktestResult } from '../../src/engine/backtest';
import { DEFAULT_COSTS, useStore, useTheme } from '../../src/store/useStore';
import { ActionButton, Card, Chip, fmtMoney, fmtPrice, fmtSigned, Label, Screen, Sub, Title } from '../../src/ui/common';

const TFS: Timeframe[] = ['15m', '1h', '4h', '1d'];

export default function BacktestScreen() {
  const t = useTheme();
  const providers = useProviders();
  const settings = useStore((s) => s.settings);
  const [symbolId, setSymbolId] = useState('BTC');
  const [tf, setTf] = useState<Timeframe>('1d');
  const [strategy, setStrategy] = useState<'ma' | 'rsi' | 'breakout'>('ma');
  const router = useRouter();
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [ranAt, setRanAt] = useState('');
  const info = getSymbol(symbolId);

  const barsQuery = useQuery({
    queryKey: ['bt-bars', symbolId, tf, settings.alpacaKeyId ? 'a' : '', settings.twelveDataKey ? 't' : ''],
    queryFn: () => providers.byAssetClass[info!.assetClass].getBars(symbolId, tf, { limit: 500 }),
    enabled: !!info, retry: 0,
  });
  const bars = useMemo(() => barsQuery.data ?? [], [barsQuery.data]);

  function run() {
    if (!info || bars.length < 60) return;
    // Percentage stops: computed from each entry's own close inside the
    // strategy — constant tightness across the run, no lookahead.
    const strat = strategy === 'ma'
      ? maCrossoverStrategy({ fastPeriod: 10, slowPeriod: 30, stopPct: 4, takeProfitPct: 8 })
      : strategy === 'breakout'
        ? rangeBreakoutStrategy({ lookback: 20, exitLookback: 10, stopPct: 4, takeProfitPct: 8 })
        : rsiMeanReversionStrategy({ stopPct: 4, takeProfitPct: 8 });
    const res = runBacktest(bars, strat, {
      symbol: symbolId, assetClass: info.assetClass, startingBalance: 10_000,
      riskPct: 1, costModel: DEFAULT_COSTS[info.assetClass], defaultSize: 1,
    });
    setResult(res);
    setRanAt(new Date().toLocaleTimeString());
  }

  const s = result?.summary;
  return (
    <Screen>
      <Title>Backtest</Title>
      <Sub>Bar-by-bar, no lookahead — strategies only ever see past candles. If stop and take-profit fall inside one candle, the stop resolves first. Costs are always charged.</Sub>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {listSymbols('crypto').concat(listSymbols('stock').slice(0, 3)).map((x) => (
          <Chip key={x.id} label={x.display} active={x.id === symbolId} theme={t} onPress={() => { setSymbolId(x.id); setResult(null); }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {TFS.map((x) => <Chip key={x} label={x.toUpperCase()} active={x === tf} theme={t} onPress={() => { setTf(x); setResult(null); }} />)}
        <Chip label="MA crossover 10/30" active={strategy === 'ma'} theme={t} onPress={() => setStrategy('ma')} />
        <Chip label="RSI mean-reversion" active={strategy === 'rsi'} theme={t} onPress={() => setStrategy('rsi')} />
        <Chip label="Range breakout 20/10" active={strategy === 'breakout'} theme={t} onPress={() => setStrategy('breakout')} />
        <Chip label="▶ Replay mode" active={false} theme={t} onPress={() => router.push('/replay')} />
      </View>

      <Card>
        <Text style={{ color: t.textSecondary, fontSize: 13, lineHeight: 19 }}>
          {barsQuery.isError
            ? 'Could not load history for this symbol. Crypto needs no key; stocks need Alpaca keys in Settings.'
            : bars.length
              ? `${bars.length} bars loaded (${tf}) · ${new Date(bars[0]!.t).toLocaleDateString()} → ${new Date(bars[bars.length - 1]!.t).toLocaleDateString()}`
              : 'Loading history…'}
        </Text>
        <View style={{ marginTop: 10 }}>
          <ActionButton label="Run backtest" color={t.accent} onPress={run} disabled={bars.length < 60} />
        </View>
      </Card>

      {s && result && (
        <>
          <Label>RESULT · RAN {ranAt}</Label>
          <Card>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {[
                ['Net P/L', fmtSigned(s.netPnl), s.netPnl >= 0 ? t.up : t.down],
                ['Trades', String(s.tradeCount), t.text],
                ['Win rate', `${Math.round(s.winRate * 100)}%`, t.text],
                ['Profit factor', s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2), t.text],
                ['Max drawdown', fmtMoney(s.maxDrawdown), t.down],
                ['Expectancy', s.expectancyR === null ? '—' : `${s.expectancyR.toFixed(2)}R`, t.text],
                ['Sharpe (per-trade)', s.sharpe.toFixed(2), t.text],
                ['Avg win / loss', `${fmtMoney(s.avgWin)} / ${fmtMoney(s.avgLoss)}`, t.text],
              ].map(([k, v, c]) => (
                <View key={k as string} style={{ width: '50%', marginBottom: 10 }}>
                  <Label>{k as string}</Label>
                  <Text style={{ color: c as string, fontSize: 16.5, fontWeight: '800' }}>{v as string}</Text>
                </View>
              ))}
            </View>
            {result.warnings.map((w) => (
              <Text key={w} style={{ color: t.warning, fontSize: 12.5, marginTop: 4 }}>⚠ {w}</Text>
            ))}
            <Text style={{ color: t.textFaint, fontSize: 12, marginTop: 6 }}>Intrabar rule: {result.intrabarRule}. Per-trade Sharpe is not annualised.</Text>
          </Card>

          <Label>TRADES ({result.trades.length})</Label>
          {result.trades.slice(-12).reverse().map((tr) => (
            <Card key={tr.id} style={{ paddingVertical: 9 }}>
              <Text style={{ color: t.text, fontSize: 13 }}>
                {tr.side.toUpperCase()} {tr.size.toFixed(4)} · {fmtPrice(tr.entryPrice, info?.precision ?? 2)} → {fmtPrice(tr.exitPrice, info?.precision ?? 2)} · <Text style={{ color: tr.pnl >= 0 ? t.up : t.down, fontWeight: '700' }}>{fmtSigned(tr.pnl)}</Text>
                <Text style={{ color: t.textFaint }}> · {tr.exitReason}{tr.ambiguous ? ' · ambiguous bar (stop-first)' : ''}</Text>
              </Text>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
