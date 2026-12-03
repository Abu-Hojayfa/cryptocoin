import React from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';

import { THEME_PRESETS } from '../src/theme/shades';
import { useStore, useTheme } from '../src/store/useStore';
import { Card, Chip, inputStyle, Label, Screen, Sub, Title } from '../src/ui/common';

function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
      <View style={{ width: 26, height: 26, borderRadius: 7, backgroundColor: value, borderWidth: 1, borderColor: t.border, marginRight: 10 }} />
      <Text style={{ color: t.text, flex: 1, fontSize: 13.5 }}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} autoCapitalize="characters" style={[inputStyle(t), { width: 96, paddingVertical: 6, fontSize: 12.5 }]} />
    </View>
  );
}

export default function SettingsScreen() {
  const t = useTheme();
  const themeIndex = useStore((s) => s.themeIndex);
  const setThemeIndex = useStore((s) => s.setThemeIndex);
  const candleOverride = useStore((s) => s.candleOverride);
  const setCandleOverride = useStore((s) => s.setCandleOverride);
  const colorBarsPrevClose = useStore((s) => s.colorBarsPrevClose);
  const setColorBarsPrevClose = useStore((s) => s.setColorBarsPrevClose);
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);

  const up = { ...t.candleUp, ...(candleOverride?.up ?? {}) };
  const down = { ...t.candleDown, ...(candleOverride?.down ?? {}) };
  const setPart = (dir: 'up' | 'down', part: 'body' | 'border' | 'wick', hex: string) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
    const next = {
      up: { ...(candleOverride?.up ?? {}), ...(dir === 'up' ? { [part]: hex } : {}) },
      down: { ...(candleOverride?.down ?? {}), ...(dir === 'down' ? { [part]: hex } : {}) },
    };
    setCandleOverride(next);
  };

  return (
    <Screen>
      <Title>Settings</Title>
      <Sub>Theme templates, candle colours, risk guardrails and provider keys. Keys are stored on this device only and never leave it except to their own provider.</Sub>

      <Label>TEMPLATE — THEME (FROM ONE SEED, ALL SHADES)</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 }}>
        {THEME_PRESETS.map((p, i) => (
          <Chip key={p.name} label={p.name} active={i === themeIndex} theme={t} onPress={() => setThemeIndex(i)} />
        ))}
      </View>

      <Card>
        <Label>CANDLES — UP</Label>
        <ColorRow label="Body" value={up.body.startsWith('#') ? up.body : '#37E39F'} onChange={(h) => setPart('up', 'body', h)} />
        <ColorRow label="Borders" value={up.border.startsWith('#') ? up.border : '#2BB673'} onChange={(h) => setPart('up', 'border', h)} />
        <ColorRow label="Wick" value={up.wick.startsWith('#') ? up.wick : '#2BB673'} onChange={(h) => setPart('up', 'wick', h)} />
        <Label>CANDLES — DOWN</Label>
        <ColorRow label="Body" value={down.body.startsWith('#') ? down.body : '#F6465D'} onChange={(h) => setPart('down', 'body', h)} />
        <ColorRow label="Borders" value={down.border.startsWith('#') ? down.border : '#C73E54'} onChange={(h) => setPart('down', 'border', h)} />
        <ColorRow label="Wick" value={down.wick.startsWith('#') ? down.wick : '#C73E54'} onChange={(h) => setPart('down', 'wick', h)} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
          <Text style={{ color: t.text, fontSize: 13.5, flex: 1 }}>Color bars based on previous close</Text>
          <Switch value={colorBarsPrevClose} onValueChange={setColorBarsPrevClose} />
        </View>
        {!!candleOverride && (
          <Pressable onPress={() => setCandleOverride(null)} style={{ marginTop: 8 }}>
            <Text style={{ color: t.accent, fontWeight: '700', fontSize: 13 }}>Reset candle colours to theme</Text>
          </Pressable>
        )}
        <Text style={{ color: t.textFaint, fontSize: 11.5, marginTop: 6 }}>Theme colours are generated as HSL shades; type a #RRGGBB hex here to override any single part — your override wins over the template, like TradingView's Settings → Symbol → Candles.</Text>
      </Card>

      <Card>
        <Label>RISK GUARDRAILS</Label>
        <Text style={{ color: t.textSecondary, fontSize: 13, marginBottom: 8 }}>Daily loss limit (% of day-start equity). At the limit, opening new trades locks until tomorrow. 0 disables it — not recommended.</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {[0, 1, 2, 3, 5].map((v) => (
            <Chip key={v} label={v === 0 ? 'Off' : `${v}%`} active={settings.dailyLossLimitPct === v} theme={t} onPress={() => updateSettings({ dailyLossLimitPct: v })} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
          <Text style={{ color: t.text, fontSize: 13.5, flex: 1 }}>Auto-capture chart screenshot when a trade closes from the Chart tab</Text>
          <Switch value={settings.autoScreenshotOnClose} onValueChange={(v) => updateSettings({ autoScreenshotOnClose: v })} />
        </View>
      </Card>

      <Card>
        <Label>PROVIDER KEYS (OPTIONAL)</Label>
        <Text style={{ color: t.textSecondary, fontSize: 13, marginBottom: 8 }}>Crypto (Binance) needs no key. Stocks/indices use your own Alpaca paper keys; FX/metals use Twelve Data — note its free tier is licensed for evaluation only, so treat FX/metals data accordingly.</Text>
        <Label>ALPACA KEY ID</Label>
        <TextInput value={settings.alpacaKeyId} onChangeText={(v) => updateSettings({ alpacaKeyId: v })} style={[inputStyle(t), { marginBottom: 10 }]} autoCapitalize="none" />
        <Label>ALPACA SECRET</Label>
        <TextInput value={settings.alpacaSecret} onChangeText={(v) => updateSettings({ alpacaSecret: v })} style={[inputStyle(t), { marginBottom: 10 }]} autoCapitalize="none" secureTextEntry />
        <Label>TWELVE DATA KEY</Label>
        <TextInput value={settings.twelveDataKey} onChangeText={(v) => updateSettings({ twelveDataKey: v })} style={inputStyle(t)} autoCapitalize="none" secureTextEntry />
      </Card>

      <Card>
        <Label>DISPLAY CURRENCY (DISPLAY ONLY)</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {(['USD', 'EUR', 'BDT'] as const).map((c) => (
            <Chip key={c} label={c} active={settings.displayCurrency === c} theme={t} onPress={() => updateSettings({ displayCurrency: c })} />
          ))}
        </View>
        <Text style={{ color: t.textFaint, fontSize: 11.5 }}>Account maths stays in USD in this alpha; the display conversion lands with the FX rates feed.</Text>
      </Card>
    </Screen>
  );
}
