import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../store/useStore';
import type { ThemeTokens } from '../theme/shades';

export function fmtPrice(v: number, precision = 2): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision });
}
export function fmtMoney(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function fmtSigned(v: number): string {
  return `${v >= 0 ? '+' : ''}${fmtMoney(v)}`;
}

export function Screen({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      {children}
    </ScrollView>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: object }) {
  const t = useTheme();
  return (
    <View style={[{ backgroundColor: t.surface, borderColor: t.border, borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 }, style]}>
      {children}
    </View>
  );
}

export function Title({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return <Text style={{ color: t.text, fontSize: 20, fontWeight: '800', marginBottom: 4 }}>{children}</Text>;
}
export function Sub({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return <Text style={{ color: t.textSecondary, fontSize: 13, marginBottom: 12 }}>{children}</Text>;
}
export function Label({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return <Text style={{ color: t.textFaint, fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 }}>{children}</Text>;
}

export function Chip({ label, active, onPress, theme }: { label: string; active: boolean; onPress: () => void; theme: ThemeTokens }) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, marginRight: 6, marginBottom: 6,
        backgroundColor: active ? theme.accent : theme.raised,
        borderWidth: 1, borderColor: active ? theme.accent : theme.border,
      }}
    >
      <Text style={{ color: active ? '#fff' : theme.text, fontSize: 12.5, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

export function ActionButton({ label, onPress, color, disabled }: { label: string; onPress: () => void; color: string; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={{ backgroundColor: color, opacity: disabled ? 0.45 : 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center', flex: 1 }}
    >
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

export const inputStyle = (t: ThemeTokens) => ({
  backgroundColor: t.raised, borderColor: t.border, borderWidth: 1, borderRadius: 9,
  color: t.text, paddingHorizontal: 11, paddingVertical: 9, fontSize: 14,
});

export const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
