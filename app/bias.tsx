import { useQueries } from '@tanstack/react-query';
import React from 'react';
import { Text, View } from 'react-native';

import { getSymbol } from '../src/core/symbols';
import type { Timeframe } from '../src/core/types';
import { useProviders } from '../src/data/useProviders';
import { biasForBars, overallBias, type Bias } from '../src/engine/bias';
import { useStore, useTheme } from '../src/store/useStore';
import { Card, Label, Screen, Sub, Title } from '../src/ui/common';

const TFS: Timeframe[] = ['15m', '1h', '4h', '1d'];

function biasColor(b: Bias, t: ReturnType<typeof useTheme>): string {
  return b === 'bullish' ? t.up : b === 'bearish' ? t.down : b === 'neutral' ? t.textSecondary : t.textFaint;
}
function biasLabel(b: Bias): string {
  return b === 'bullish' ? '▲ Bull' : b === 'bearish' ? '▼ Bear' : b === 'neutral' ? '• Neutral' : '— n/a';
}

/**
 * MTF bias board (SPEC §12): one simple trend filter (EMA20/50 + RSI)
 * read across 15m/1H/4H/1D for every watchlist symbol. A context tool,
 * not a trade signal — conflicting timeframes are shown as they are.
 */
export default function BiasScreen() {
  const t = useTheme();
  const providers = useProviders();
  const watchlist = useStore((s) => s.watchlist);
  const settings = useStore((s) => s.settings);

  const combos = watchlist.flatMap((symbol) => TFS.map((tf) => ({ symbol, tf })));
  const results = useQueries({
    queries: combos.map(({ symbol, tf }) => {
      const info = getSymbol(symbol);
      const provider = info ? providers.byAssetClass[info.assetClass] : undefined;
      return {
        queryKey: ['bias', symbol, tf, settings.alpacaKeyId ? 'a' : '', settings.twelveDataKey ? 't' : ''],
        queryFn: () => provider!.getBars(symbol, tf, { limit: 120 }),
        enabled: !!provider,
        retry: 0,
        staleTime: 120_000,
      };
    }),
  });

  return (
    <Screen>
      <Title>MTF Bias Board</Title>
      <Sub>EMA20 vs EMA50 + RSI(14) agreement per timeframe. A trend filter for context — not a signal to trade.</Sub>
      {watchlist.map((symbol) => {
        const info = getSymbol(symbol);
        if (!info) return null;
        const perTf: Record<string, ReturnType<typeof biasForBars>> = {};
        TFS.forEach((tf, i) => {
          const q = results[combos.findIndex((c) => c.symbol === symbol && c.tf === tf)];
          perTf[tf] = q?.data ? biasForBars(q.data) : { bias: 'unknown', emaFast: null, emaSlow: null, rsi: null };
          void i;
        });
        const overall = overallBias(perTf);
        return (
          <Card key={symbol}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Label>{info.display} · {info.name}</Label>
              <Text style={{ color: biasColor(overall, t), fontWeight: '800', fontSize: 13 }}>{biasLabel(overall).toUpperCase()}</Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
              {TFS.map((tf) => (
                <View key={tf} style={{ alignItems: 'center', flex: 1 }}>
                  <Text style={{ color: t.textFaint, fontSize: 11 }}>{tf.toUpperCase()}</Text>
                  <Text style={{ color: biasColor(perTf[tf]!.bias, t), fontWeight: '700', fontSize: 12.5 }}>{biasLabel(perTf[tf]!.bias)}</Text>
                  <Text style={{ color: t.textFaint, fontSize: 10.5 }}>{perTf[tf]!.rsi !== null ? `RSI ${perTf[tf]!.rsi!.toFixed(0)}` : ''}</Text>
                </View>
              ))}
            </View>
          </Card>
        );
      })}
      <Text style={{ color: t.textFaint, fontSize: 11.5 }}>
        Symbols without a configured provider (stocks need Alpaca, FX/metals need Twelve Data) show n/a — nothing is estimated or faked. Star symbols in Markets to change this board.
      </Text>
    </Screen>
  );
}
