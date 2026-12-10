import { Ionicons } from '@expo/vector-icons';
import { Tabs, useRouter } from 'expo-router';
import React from 'react';
import { Pressable, Text } from 'react-native';

import { useTheme } from '../../src/store/useStore';

export default function TabsLayout() {
  const t = useTheme();
  const router = useRouter();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: t.bg },
        headerTitleStyle: { color: t.text, fontWeight: '800' },
        headerShadowVisible: false,
        tabBarStyle: { backgroundColor: t.surface, borderTopColor: t.border, height: 62, paddingBottom: 6 },
        tabBarActiveTintColor: t.accent,
        tabBarInactiveTintColor: t.textFaint,
        headerRight: () => (
          <Pressable onPress={() => router.push('/settings')} style={{ marginRight: 16 }} accessibilityLabel="Settings">
            <Text style={{ fontSize: 19 }}>⚙️</Text>
          </Pressable>
        ),
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Markets', tabBarLabel: 'Markets', tabBarIcon: ({ color, size }) => <Ionicons name="stats-chart" size={size} color={color as string} /> }} />
      <Tabs.Screen name="chart" options={{ title: 'Chart & Trade', tabBarLabel: 'Chart', tabBarIcon: ({ color, size }) => <Ionicons name="trending-up" size={size} color={color as string} /> }} />
      <Tabs.Screen name="portfolio" options={{ title: 'Portfolio', tabBarLabel: 'Portfolio', tabBarIcon: ({ color, size }) => <Ionicons name="wallet" size={size} color={color as string} /> }} />
      <Tabs.Screen name="backtest" options={{ title: 'Backtest', tabBarLabel: 'Backtest', tabBarIcon: ({ color, size }) => <Ionicons name="play-back" size={size} color={color as string} /> }} />
      <Tabs.Screen name="journal" options={{ title: 'Journal', tabBarLabel: 'Journal', tabBarIcon: ({ color, size }) => <Ionicons name="book" size={size} color={color as string} /> }} />
    </Tabs>
  );
}
