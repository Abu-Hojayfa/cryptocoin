import { useQueries } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { getSessionState } from '../../src/data';
import { useProviders } from '../../src/data/useProviders';
import { listSymbols, searchCatalogue } from '../../src/core/symbols';
import type { AssetClass, SymbolInfo } from '../../src/core/types';
import { useStore, useTheme } from '../../src/store/useStore';
import { fireLocalNotification } from '../../src/ui/notify';
import { Card, Chip, fmtPrice, inputStyle, Label, Screen, Sub, Title } from '../../src/ui/common';

const CLASSES: { id: AssetClass | 'watch'; label: string }[] = [
  { id: 'watch', label: '★ Watchlist' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'fx', label: 'FX' },
  { id: 'metal', label: 'Metals' },
  { id: 'stock', label: 'NASDAQ / Stocks' },
  { id: 'index', label: 'Indices' },
];

export default function MarketsScreen() {
  const t = useTheme();
  const router = useRouter();
  const providers = useProviders();
  const [cls, setCls] = useState<AssetClass | 'watch'>('watch');
  const [query, setQuery] = useState('');
  const watchlist = useStore((s) => s.watchlist);
  const toggleWatch = useStore((s) => s.toggleWatch);
  const selectSymbol = useStore((s) => s.selectSymbol);
  const settings = useStore((s) => s.settings);

  const symbols: SymbolInfo[] = useMemo(() => {
    if (query.trim()) return searchCatalogue(query.trim());
    if (cls === 'watch') return listSymbols().filter((s) => watchlist.includes(s.id));
    return listSymbols(cls);
  }, [cls, query, watchlist]);

  // Live quotes only where a keyless/keyed provider is actually configured:
  // crypto always (Binance); stocks/FX only when the user added keys.
  const quotable = symbols.filter(
    (s) => s.assetClass === 'crypto' || Boolean(settings.alpacaKeyId || settings.twelveDataKey),
  );
  const quotes = useQueries({
    queries: quotable.map((s) => ({
      queryKey: ['quote', s.id, settings.alpacaKeyId ? 'a' : '', settings.twelveDataKey ? 't' : ''],
      queryFn: () => providers.byAssetClass[s.assetClass].getQuote(s.id),
      staleTime: 20_000,
      refetchInterval: 30_000,
      retry: 0,
    })),
  });
  const quoteById = new Map(quotable.map((s, i) => [s.id, quotes[i]]));

  // Price-alert watcher for quoted symbols (the Chart screen watches the
  // charted symbol's bars). Uses getState so quote refetches don't need
  // store subscriptions here.
  const quoteSig = quotable.map((s, i) => `${s.id}:${quotes[i]?.data?.price ?? ''}`).join('|');
  React.useEffect(() => {
    const { checkAlerts } = useStore.getState();
    quotable.forEach((s, i) => {
      const price = quotes[i]?.data?.price;
      if (price === undefined) return;
      for (const a of checkAlerts(s.id, price)) {
        void fireLocalNotification(`Price alert — ${s.display}`, `${s.display} crossed ${a.condition} ${a.price} (now ${price}).`);
      }
    });
    // quoteSig captures the quote values; quotable/quotes are its inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteSig]);

  return (
    <Screen>
      <Title>Markets</Title>
      <Sub>Crypto, FX, metals, NASDAQ stocks and indices — one paper account. Prices are live where a provider is configured; nothing here is simulated.</Sub>
      <View style={{ flexDirection: 'row', marginBottom: 10 }}>
        <Chip label="🧭 MTF Bias Board" active={false} theme={t} onPress={() => router.push('/bias')} />
      </View>

      <TextInput
        value={query} onChangeText={setQuery} placeholder="Search symbols…"
        placeholderTextColor={t.textFaint} style={[inputStyle(t), { marginBottom: 12 }]}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {CLASSES.map((c) => (
          <Chip key={c.id} label={c.label} active={cls === c.id && !query} theme={t} onPress={() => { setCls(c.id); setQuery(''); }} />
        ))}
      </View>

      {symbols.length === 0 && (
        <Card><Text style={{ color: t.textSecondary }}>No symbols here yet. Star a symbol to add it to your watchlist.</Text></Card>
      )}

      {symbols.map((s) => {
        const q = quoteById.get(s.id);
        const open = getSessionState(s.id) === 'open';
        const starred = watchlist.includes(s.id);
        return (
          <Pressable
            key={s.id}
            onPress={() => { selectSymbol(s.id); router.push('/(tabs)/chart'); }}
            style={{ backgroundColor: t.surface, borderColor: t.border, borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 8, flexDirection: 'row', alignItems: 'center' }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontWeight: '700', fontSize: 15 }}>{s.display} <Text style={{ color: t.textFaint, fontWeight: '400', fontSize: 12 }}>{s.name}</Text></Text>
              <Text style={{ color: open ? t.up : t.textFaint, fontSize: 11.5, marginTop: 2 }}>
                {open ? '● Market open' : '○ Market closed'} · {s.assetClass.toUpperCase()}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end', marginRight: 10 }}>
              {q?.data ? (
                <>
                  <Text style={{ color: t.text, fontWeight: '700', fontSize: 15 }}>{fmtPrice(q.data.price, s.precision)}</Text>
                  <Text style={{ color: (q.data.changePct24h ?? 0) >= 0 ? t.up : t.down, fontSize: 12 }}>
                    {(q.data.changePct24h ?? 0) >= 0 ? '+' : ''}{(q.data.changePct24h ?? 0).toFixed(2)}% 24h
                  </Text>
                </>
              ) : q?.isError ? (
                <Text style={{ color: t.textFaint, fontSize: 12 }}>unavailable</Text>
              ) : quotable.includes(s) ? (
                <Text style={{ color: t.textFaint, fontSize: 12 }}>loading…</Text>
              ) : (
                <Text style={{ color: t.textFaint, fontSize: 12 }}>add API key in Settings</Text>
              )}
            </View>
            <Pressable onPress={() => toggleWatch(s.id)} hitSlop={8}>
              <Text style={{ fontSize: 19, color: starred ? t.warning : t.textFaint }}>{starred ? '★' : '☆'}</Text>
            </Pressable>
          </Pressable>
        );
      })}

      <Label>SESSIONS (APPROXIMATE, UTC)</Label>
      <Card>
        <Text style={{ color: t.textSecondary, fontSize: 12.5, lineHeight: 18 }}>
          Crypto trades 24/7. FX is 24/5. US equities 14:30–21:00 UTC (ignores DST and holidays in this alpha). A closed market shows its last price — it is never presented as live.
        </Text>
      </Card>
    </Screen>
  );
}
