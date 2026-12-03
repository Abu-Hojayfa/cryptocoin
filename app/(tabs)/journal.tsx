import React, { useMemo, useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';

import { getSymbol } from '../../src/core/symbols';
import { sessionOf, winRateBy } from '../../src/engine/journal';
import { useStore, useTheme } from '../../src/store/useStore';
import { Card, Chip, fmtPrice, fmtSigned, inputStyle, Label, Screen, Sub, Title } from '../../src/ui/common';

const SETUPS = ['breakout', 'pullback', 'reversal', 'news', 'range'];
const EMOTIONS = ['calm', 'confident', 'fomo', 'fearful', 'tilted'];
const MISTAKES = ['none', 'early entry', 'late exit', 'oversized', 'no stop', 'revenge trade'];

export default function JournalScreen() {
  const t = useTheme();
  const journal = useStore((s) => s.journal);
  const updateJournal = useStore((s) => s.updateJournal);
  const [openId, setOpenId] = useState<string | null>(null);

  const bySetup = useMemo(() => winRateBy(journal, 'setupTag'), [journal]);
  const bySession = useMemo(() => winRateBy(journal, 'session'), [journal]);
  const closed = journal.filter((j) => j.pnl !== undefined);

  return (
    <Screen>
      <Title>Journal</Title>
      <Sub>Every closed paper trade lands here automatically — with its chart screenshot when you enabled auto-capture. Tag the setup, be honest about the mistake; the patterns below only work if you are.</Sub>

      {closed.length > 0 && (
        <Card>
          <Label>WIN RATE BY SETUP</Label>
          {Object.entries(bySetup).map(([k, v]) => (
            <Text key={k} style={{ color: t.textSecondary, fontSize: 13, marginBottom: 3 }}>{k}: {Math.round(v.winRate * 100)}% · {v.trades} trades · {fmtSigned(v.netPnl)}{v.expectancyR !== null ? ` · ${v.expectancyR.toFixed(2)}R exp.` : ''}</Text>
          ))}
          <Label>BY SESSION (APPROX, UTC)</Label>
          {Object.entries(bySession).map(([k, v]) => (
            <Text key={k} style={{ color: t.textSecondary, fontSize: 13, marginBottom: 3 }}>{k}: {Math.round(v.winRate * 100)}% · {v.trades} trades · {fmtSigned(v.netPnl)}</Text>
          ))}
        </Card>
      )}

      {journal.length === 0 && <Card><Text style={{ color: t.textSecondary }}>No entries yet. Close a paper trade and it will appear here.</Text></Card>}

      {journal.map((j) => {
        const info = getSymbol(j.symbol);
        const open = openId === j.id;
        return (
          <Card key={j.id}>
            <Pressable onPress={() => setOpenId(open ? null : j.id)}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ color: t.text, fontWeight: '700', fontSize: 14.5 }}>
                  {info?.display ?? j.symbol} · {j.side.toUpperCase()} · {j.timeframe.toUpperCase()}
                </Text>
                <Text style={{ color: (j.pnl ?? 0) >= 0 ? t.up : t.down, fontWeight: '800', fontSize: 14 }}>
                  {j.pnl !== undefined ? fmtSigned(j.pnl) : 'open'}{j.rMultiple !== undefined ? ` (${j.rMultiple.toFixed(2)}R)` : ''}
                </Text>
              </View>
              <Text style={{ color: t.textFaint, fontSize: 12, marginTop: 3 }}>
                {new Date(j.openedAt).toLocaleString()} · {sessionOf(j.openedAt)} session · entry {fmtPrice(j.entry, info?.precision ?? 2)}{j.exit !== undefined ? ` → ${fmtPrice(j.exit, info?.precision ?? 2)}` : ''} · {j.source}
              </Text>
            </Pressable>

            {j.screenshots.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
                {j.screenshots.map((uri) => (
                  <Image key={uri} source={{ uri }} style={{ width: 150, height: 96, borderRadius: 8, marginRight: 8, marginBottom: 4, backgroundColor: t.raised }} resizeMode="cover" />
                ))}
              </View>
            )}

            {open && (
              <View style={{ marginTop: 10 }}>
                <Label>SETUP</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {SETUPS.map((s) => <Chip key={s} label={s} active={j.setupTag === s} theme={t} onPress={() => updateJournal(j.id, { setupTag: s })} />)}
                </View>
                <Label>EMOTION</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {EMOTIONS.map((s) => <Chip key={s} label={s} active={j.emotionTag === s} theme={t} onPress={() => updateJournal(j.id, { emotionTag: s })} />)}
                </View>
                <Label>MISTAKE</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {MISTAKES.map((s) => <Chip key={s} label={s} active={j.mistakeTag === s} theme={t} onPress={() => updateJournal(j.id, { mistakeTag: s })} />)}
                </View>
                <Label>NOTES</Label>
                <TextInput
                  value={j.notes} onChangeText={(v) => updateJournal(j.id, { notes: v })}
                  placeholder="What did you see? What would you do differently?"
                  placeholderTextColor={t.textFaint} multiline
                  style={[inputStyle(t), { minHeight: 64, textAlignVertical: 'top' }]}
                />
              </View>
            )}
          </Card>
        );
      })}
    </Screen>
  );
}
