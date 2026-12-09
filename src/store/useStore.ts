import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { AssetClass, SymbolId, Timeframe } from '../core/types';
import {
  closePosition,
  openPosition,
  processBar,
  type ClosedLeg,
  type CostModel,
  type PaperAccount,
  type Position,
  createAccount,
} from '../engine/paper';
import { makeEntryFromTrade, type JournalEntry } from '../engine/journal';
import type { Bar } from '../core/types';
import { buildTheme, THEME_PRESETS, type CandleColors } from '../theme/shades';

/** Default per-class costs — always applied, never zero in the UI (SPEC §8/§9). */
export const DEFAULT_COSTS: Record<AssetClass, CostModel> = {
  crypto: { spreadBps: 10, commissionPerTrade: 0 },
  fx: { spreadBps: 8, commissionPerTrade: 0 },
  metal: { spreadBps: 12, commissionPerTrade: 0 },
  stock: { spreadBps: 5, commissionPerTrade: 1 },
  index: { spreadBps: 6, commissionPerTrade: 1 },
};

export interface Drawing {
  id: string;
  symbol: SymbolId;
  type: 'trend' | 'hline' | 'rect' | 'fib' | 'position' | 'text';
  points: { t: number; price: number }[];
  color: string;
  text?: string;
  createdAt: number;
}

export interface PriceAlert {
  id: string;
  symbol: SymbolId;
  condition: 'above' | 'below';
  price: number;
  createdAt: number;
  triggeredAt?: number;
}

export interface Settings {
  dailyLossLimitPct: number; // 0 = disabled
  autoScreenshotOnClose: boolean;
  alpacaKeyId: string;
  alpacaSecret: string;
  twelveDataKey: string;
  displayCurrency: 'USD' | 'EUR' | 'BDT';
}

interface AppState {
  themeIndex: number;
  candleOverride: { up: Partial<CandleColors>; down: Partial<CandleColors> } | null;
  colorBarsPrevClose: boolean;
  selectedSymbol: SymbolId;
  timeframe: Timeframe;
  watchlist: SymbolId[];
  account: PaperAccount;
  dayStartEquity: number;
  dayKey: string;
  positions: Position[];
  journal: JournalEntry[];
  drawings: Drawing[];
  drawingsPast: Drawing[][];
  drawingsFuture: Drawing[][];
  alerts: PriceAlert[];
  pendingShots: Record<string, string>; // positionId -> screenshot uri taken at entry
  settings: Settings;

  setThemeIndex: (i: number) => void;
  setCandleOverride: (o: AppState['candleOverride']) => void;
  setColorBarsPrevClose: (b: boolean) => void;
  selectSymbol: (s: SymbolId) => void;
  setTimeframe: (tf: Timeframe) => void;
  toggleWatch: (s: SymbolId) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  addDrawing: (d: Drawing) => void;
  clearDrawings: (symbol: SymbolId) => void;
  undoDrawing: () => void;
  redoDrawing: () => void;
  addAlert: (a: Omit<PriceAlert, 'id' | 'createdAt'>) => void;
  removeAlert: (id: string) => void;
  /** Mark alerts hit by `price` as triggered; returns the newly triggered. */
  checkAlerts: (symbol: SymbolId, price: number) => PriceAlert[];
  setPendingShot: (positionId: string, uri: string) => void;

  openTrade: (args: {
    symbol: SymbolId; assetClass: AssetClass; side: 'long' | 'short';
    size: number; price: number; stopLoss?: number; takeProfit?: number;
    timeframe: Timeframe; screenshotUri?: string;
  }) => Position;
  closeTrade: (positionId: string, price: number, timeframe: Timeframe, screenshotUri?: string) => ClosedLeg | null;
  applyBar: (symbol: SymbolId, bar: Bar, timeframe: Timeframe, barEndMs?: number) => ClosedLeg[];
  resetAccount: () => void;
  updateJournal: (id: string, patch: Partial<JournalEntry>) => void;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

let seq = 0;
function uid(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now()}-${seq}`;
}

function legToEntry(
  leg: ClosedLeg,
  position: Position,
  timeframe: Timeframe,
  screenshots: string[],
): JournalEntry {
  return makeEntryFromTrade({
    tradeId: `${leg.positionId}-${leg.closedAt}-${leg.size}`,
    symbol: leg.symbol,
    timeframe,
    side: leg.side,
    entry: leg.entryPrice,
    exit: leg.exitPrice,
    sl: position.initialStopLoss,
    tp: position.takeProfit,
    size: leg.size,
    pnl: leg.pnl,
    rMultiple: leg.rMultiple,
    source: 'live-paper',
    openedAt: position.openedAt,
    closedAt: leg.closedAt,
    screenshots,
  });
}

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      themeIndex: 0,
      candleOverride: null,
      colorBarsPrevClose: false,
      selectedSymbol: 'BTC',
      timeframe: '15m',
      watchlist: ['BTC', 'ETH', 'XAUUSD', 'EURUSD', 'NVDA'],
      account: createAccount(10_000),
      dayStartEquity: 10_000,
      dayKey: todayKey(),
      positions: [],
      journal: [],
      drawings: [],
      drawingsPast: [],
      drawingsFuture: [],
      alerts: [],
      pendingShots: {},
      settings: {
        dailyLossLimitPct: 2,
        autoScreenshotOnClose: false,
        alpacaKeyId: '',
        alpacaSecret: '',
        twelveDataKey: '',
        displayCurrency: 'USD',
      },

      setThemeIndex: (i) => set({ themeIndex: i }),
      setCandleOverride: (o) => set({ candleOverride: o }),
      setColorBarsPrevClose: (b) => set({ colorBarsPrevClose: b }),
      selectSymbol: (s) => set({ selectedSymbol: s }),
      setTimeframe: (tf) => set({ timeframe: tf }),
      toggleWatch: (s) =>
        set((st) => ({
          watchlist: st.watchlist.includes(s)
            ? st.watchlist.filter((x) => x !== s)
            : [...st.watchlist, s],
        })),
      updateSettings: (patch) => set((st) => ({ settings: { ...st.settings, ...patch } })),
      addDrawing: (d) =>
        set((st) => ({
          drawings: [...st.drawings, d],
          drawingsPast: [...st.drawingsPast.slice(-49), st.drawings],
          drawingsFuture: [],
        })),
      clearDrawings: (symbol) =>
        set((st) => {
          const next = st.drawings.filter((d) => d.symbol !== symbol);
          if (next.length === st.drawings.length) return st; // no-op: no phantom undo step
          return {
            drawings: next,
            drawingsPast: [...st.drawingsPast.slice(-49), st.drawings],
            drawingsFuture: [],
          };
        }),
      undoDrawing: () =>
        set((st) => {
          const prev = st.drawingsPast[st.drawingsPast.length - 1];
          if (!prev) return st;
          return {
            drawings: prev,
            drawingsPast: st.drawingsPast.slice(0, -1),
            drawingsFuture: [st.drawings, ...st.drawingsFuture],
          };
        }),
      redoDrawing: () =>
        set((st) => {
          const next = st.drawingsFuture[0];
          if (!next) return st;
          return {
            drawings: next,
            drawingsPast: [...st.drawingsPast, st.drawings],
            drawingsFuture: st.drawingsFuture.slice(1),
          };
        }),
      addAlert: (a) =>
        set((st) => ({
          alerts: [...st.alerts, { ...a, id: `al-${Date.now()}-${Math.floor(Math.random() * 1e4)}`, createdAt: Date.now() }],
        })),
      removeAlert: (id) => set((st) => ({ alerts: st.alerts.filter((a) => a.id !== id) })),
      checkAlerts: (symbol, price) => {
        const st = get();
        const hit = st.alerts.filter(
          (a) => a.symbol === symbol && !a.triggeredAt &&
            ((a.condition === 'above' && price >= a.price) || (a.condition === 'below' && price <= a.price)),
        );
        if (hit.length > 0) {
          const now = Date.now();
          set({ alerts: st.alerts.map((a) => (hit.some((h) => h.id === a.id) ? { ...a, triggeredAt: now } : a)) });
        }
        return hit;
      },

      setPendingShot: (positionId, uri) =>
        set((st) => ({ pendingShots: { ...st.pendingShots, [positionId]: uri } })),

      openTrade: (args) => {
        const st = get();
        const { position } = openPosition(st.account, {
          id: uid('pos'),
          symbol: args.symbol,
          assetClass: args.assetClass,
          side: args.side,
          size: args.size,
          price: args.price,
          stopLoss: args.stopLoss,
          takeProfit: args.takeProfit,
          costModel: DEFAULT_COSTS[args.assetClass],
          openedAt: Date.now(),
        });
        const pendingShots = { ...st.pendingShots };
        if (args.screenshotUri) pendingShots[position.id] = args.screenshotUri;
        set({ positions: [...st.positions, position], pendingShots });
        return position;
      },

      closeTrade: (positionId, price, timeframe, screenshotUri) => {
        const st = get();
        const position = st.positions.find((p) => p.id === positionId);
        if (!position) return null;
        const { account, leg } = closePosition(st.account, position, price, 'manual', Date.now());
        const shots = [
          ...(st.pendingShots[positionId] ? [st.pendingShots[positionId] as string] : []),
          ...(screenshotUri ? [screenshotUri] : []),
        ];
        const pendingShots = { ...st.pendingShots };
        delete pendingShots[positionId];
        set({
          account,
          positions: st.positions.filter((p) => p.id !== positionId),
          journal: [legToEntry(leg, position, timeframe, shots), ...st.journal],
          pendingShots,
        });
        return leg;
      },

      applyBar: (symbol, bar, timeframe, barEndMs) => {
        const st = get();
        let account = st.account;
        let positions = [...st.positions];
        let changed = false;
        const newEntries: JournalEntry[] = [];
        const closedLegs: ClosedLeg[] = [];
        const pendingShots = { ...st.pendingShots };
        for (const pos of st.positions.filter((p) => p.symbol === symbol)) {
          // A position can only be resolved by bars that closed after it
          // was opened — never by history from before the trade existed.
          if (barEndMs !== undefined && pos.openedAt >= barEndMs) continue;
          const result = processBar(pos, bar);
          if (result.position !== pos || result.legs.length > 0) changed = true;
          for (const leg of result.legs) {
            // processBar does not move cash; apply each leg's P&L here.
            account = { ...account, cash: account.cash + leg.pnl };
            closedLegs.push(leg);
            const shots = pendingShots[pos.id] ? [pendingShots[pos.id] as string] : [];
            newEntries.push(legToEntry(leg, pos, timeframe, shots));
          }
          if (result.position === null) {
            positions = positions.filter((p) => p.id !== pos.id);
            delete pendingShots[pos.id];
          } else {
            positions = positions.map((p) => (p.id === pos.id ? (result.position as Position) : p));
          }
        }
        if (closedLegs.length > 0) {
          set({ account, positions, journal: [...newEntries, ...st.journal], pendingShots });
        } else if (changed) {
          set({ positions });
        }
        return closedLegs;
      },

      resetAccount: () =>
        set({
          account: createAccount(10_000),
          positions: [],
          dayStartEquity: 10_000,
          dayKey: todayKey(),
          pendingShots: {},
        }),

      updateJournal: (id, patch) =>
        set((st) => ({ journal: st.journal.map((j) => (j.id === id ? { ...j, ...patch } : j)) })),
    }),
    {
      name: 'paperdesk-store-v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (st) => ({
        themeIndex: st.themeIndex,
        candleOverride: st.candleOverride,
        colorBarsPrevClose: st.colorBarsPrevClose,
        selectedSymbol: st.selectedSymbol,
        timeframe: st.timeframe,
        watchlist: st.watchlist,
        account: st.account,
        dayStartEquity: st.dayStartEquity,
        dayKey: st.dayKey,
        positions: st.positions,
        journal: st.journal,
        drawings: st.drawings,
        alerts: st.alerts,
        pendingShots: st.pendingShots,
        settings: st.settings,
      }),
    },
  ),
);

export function useTheme() {
  const themeIndex = useStore((s) => s.themeIndex);
  const preset = THEME_PRESETS[themeIndex] ?? THEME_PRESETS[0];
  return buildTheme(preset ?? THEME_PRESETS[0]!);
}
