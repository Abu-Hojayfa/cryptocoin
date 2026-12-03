/**
 * Trade journal (SPEC.md §11): entry type, construction from a closed
 * trade, and analytics (win rate / expectancy by setup, session, or asset
 * class; R-distribution; weekly review).
 *
 * Pure functions only — storage of entries and screenshot files lives in
 * the app layer. Screenshot URIs are just strings here.
 *
 * Session model: derived from the UTC hour of the trade's open time —
 * Asia < 08:00, London 08:00–16:00, New York >= 16:00 UTC. This is an
 * APPROXIMATION: it ignores session overlaps (London/New York overlap
 * 13:00–16:00 UTC), daylight-saving shifts, and the fact that the real
 * sessions are defined in local exchange time. Good enough for journal
 * pattern-spotting; never present it as exchange-accurate.
 */

import type { AssetClass, SymbolId, Timeframe } from '../core/types';
import type { Side } from './paper';

/** Exactly as specified in SPEC.md §11. Do not add fields casually —
 *  persisted journals are validated against this shape. */
export interface JournalEntry {
  id: string; tradeId: string; symbol: SymbolId; timeframe: Timeframe;
  side: 'long' | 'short'; entry: number; exit?: number;
  sl?: number; tp?: number; size: number; pnl?: number; rMultiple?: number;
  setupTag?: string; emotionTag?: string; mistakeTag?: string;
  notes: string; screenshots: string[]; // file URIs in app storage
  source: 'live-paper' | 'backtest' | 'replay';
  openedAt: number; closedAt?: number;
}

export type SessionName = 'Asia' | 'London' | 'New York';

/** Approximate session for a UTC timestamp (see file header). */
export function sessionOf(timestampMs: number): SessionName {
  const hour = new Date(timestampMs).getUTCHours();
  if (hour < 8) return 'Asia';
  if (hour < 16) return 'London';
  return 'New York';
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

/** The minimum a closed (or open) trade must expose to become an entry.
 *  Both the paper engine's closed legs and the backtest's trade records
 *  can be adapted to this shape by the caller. */
export interface ClosedTradeLike {
  tradeId: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  side: Side;
  /** Effective entry fill price. */
  entry: number;
  exit?: number;
  sl?: number;
  tp?: number;
  size: number;
  pnl?: number;
  rMultiple?: number | null;
  source: JournalEntry['source'];
  openedAt: number;
  closedAt?: number;
  setupTag?: string;
  emotionTag?: string;
  mistakeTag?: string;
  notes?: string;
  screenshots?: string[];
}

export function makeEntryFromTrade(trade: ClosedTradeLike): JournalEntry {
  const entry: JournalEntry = {
    id: `je-${trade.tradeId}`,
    tradeId: trade.tradeId,
    symbol: trade.symbol,
    timeframe: trade.timeframe,
    side: trade.side,
    entry: trade.entry,
    size: trade.size,
    notes: trade.notes ?? '',
    screenshots: trade.screenshots ? [...trade.screenshots] : [],
    source: trade.source,
    openedAt: trade.openedAt,
  };
  if (trade.exit !== undefined) entry.exit = trade.exit;
  if (trade.sl !== undefined) entry.sl = trade.sl;
  if (trade.tp !== undefined) entry.tp = trade.tp;
  if (trade.pnl !== undefined) entry.pnl = trade.pnl;
  if (trade.rMultiple !== undefined && trade.rMultiple !== null) {
    entry.rMultiple = trade.rMultiple;
  }
  if (trade.closedAt !== undefined) entry.closedAt = trade.closedAt;
  if (trade.setupTag !== undefined) entry.setupTag = trade.setupTag;
  if (trade.emotionTag !== undefined) entry.emotionTag = trade.emotionTag;
  if (trade.mistakeTag !== undefined) entry.mistakeTag = trade.mistakeTag;
  return entry;
}

/** An entry counts as closed for analytics when it has both an exit and
 *  a P&L. Open positions journaled at entry time are excluded. */
export function isClosedEntry(entry: JournalEntry): boolean {
  return entry.exit !== undefined && entry.pnl !== undefined;
}

export function closedEntries(entries: readonly JournalEntry[]): JournalEntry[] {
  return entries.filter(isClosedEntry);
}

/* ------------------------------------------------------------------ */
/* Analytics                                                           */
/* ------------------------------------------------------------------ */

export interface GroupStats {
  trades: number;
  wins: number;
  losses: number;
  /** Fraction 0..1 of trades with pnl > 0 (NOT percent). */
  winRate: number;
  netPnl: number;
  /** Mean R-multiple over trades that have one. null if none do. */
  expectancyR: number | null;
}

function statsFor(entries: readonly JournalEntry[]): GroupStats {
  let wins = 0;
  let losses = 0;
  let netPnl = 0;
  let rSum = 0;
  let rCount = 0;
  for (const e of entries) {
    const pnl = e.pnl ?? 0;
    netPnl += pnl;
    if (pnl > 0) wins += 1;
    else if (pnl < 0) losses += 1;
    if (e.rMultiple !== undefined) {
      rSum += e.rMultiple;
      rCount += 1;
    }
  }
  return {
    trades: entries.length,
    wins,
    losses,
    winRate: entries.length > 0 ? wins / entries.length : 0,
    netPnl,
    expectancyR: rCount > 0 ? rSum / rCount : null,
  };
}

export type WinRateGroupBy = 'setupTag' | 'session' | 'assetClass';

export interface WinRateByOptions {
  /** Required when grouping by 'assetClass': JournalEntry deliberately
   *  carries no asset class (SPEC.md §11), so the caller resolves it
   *  from the symbol catalogue. */
  assetClassOf?: (symbol: SymbolId) => AssetClass;
}

/**
 * Win rate (plus net P&L and expectancy) grouped by setup tag, session,
 * or asset class. Only closed entries are counted. Untagged entries
 * group under 'untagged'.
 */
export function winRateBy(
  entries: readonly JournalEntry[],
  by: WinRateGroupBy,
  options: WinRateByOptions = {},
): Record<string, GroupStats> {
  if (by === 'assetClass' && options.assetClassOf === undefined) {
    throw new Error(
      'winRateBy: grouping by assetClass requires options.assetClassOf ' +
        '(JournalEntry has no assetClass field; resolve it from the symbol).',
    );
  }
  const groups = new Map<string, JournalEntry[]>();
  for (const e of closedEntries(entries)) {
    let key: string;
    if (by === 'setupTag') key = e.setupTag ?? 'untagged';
    else if (by === 'session') key = sessionOf(e.openedAt);
    else key = options.assetClassOf!(e.symbol);
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  const out: Record<string, GroupStats> = {};
  for (const [key, list] of groups) out[key] = statsFor(list);
  return out;
}

export interface RBucket {
  /** Inclusive lower bound of the bucket, in R. */
  bucketStart: number;
  bucketEnd: number;
  count: number;
}

/**
 * Histogram of R-multiples over closed entries that have one.
 * Buckets are `bucketSize` wide (default 0.5R), floored — so -0.3R with
 * the default size lands in the [-0.5, 0) bucket. Sorted ascending.
 */
export function rDistribution(
  entries: readonly JournalEntry[],
  bucketSize = 0.5,
): RBucket[] {
  const counts = new Map<number, number>();
  for (const e of closedEntries(entries)) {
    if (e.rMultiple === undefined) continue;
    const start = Math.floor(e.rMultiple / bucketSize) * bucketSize;
    counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bucketStart, count]) => ({
      bucketStart,
      bucketEnd: bucketStart + bucketSize,
      count,
    }));
}

/* ------------------------------------------------------------------ */
/* Weekly review                                                       */
/* ------------------------------------------------------------------ */

export interface WeeklyReview {
  /** Monday 00:00 UTC of the reviewed week. */
  weekStart: number;
  /** Start of the following week (exclusive end). */
  weekEnd: number;
  trades: number;
  wins: number;
  /** Fraction 0..1. */
  winRate: number;
  netPnl: number;
  /** Sum of R-multiples over trades that have one. */
  netR: number;
  bestSetup: { tag: string; netPnl: number; netR: number; trades: number } | null;
  worstSetup: { tag: string; netPnl: number; netR: number; trades: number } | null;
  bySetup: Record<string, GroupStats>;
}

function mondayStartUtc(ms: number): number {
  const d = new Date(ms);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const day = new Date(midnight).getUTCDay(); // 0 = Sunday
  const daysSinceMonday = (day + 6) % 7;
  return midnight - daysSinceMonday * 86_400_000;
}

/**
 * Weekly review for the week (Mon 00:00 UTC – next Mon) containing
 * `referenceMs` — by default, the week of the most recent entry, or the
 * current week when there are no entries. Trades are bucketed by their
 * CLOSE time (falling back to open time) since that is when P&L lands.
 */
export function weeklyReview(
  entries: readonly JournalEntry[],
  referenceMs?: number,
): WeeklyReview {
  let ref = referenceMs;
  if (ref === undefined) {
    let latest = -Infinity;
    for (const e of entries) {
      const t = e.closedAt ?? e.openedAt;
      if (t > latest) latest = t;
    }
    ref = latest === -Infinity ? Date.now() : latest;
  }
  const weekStart = mondayStartUtc(ref);
  const weekEnd = weekStart + 7 * 86_400_000;

  const inWeek = closedEntries(entries).filter((e) => {
    const t = e.closedAt ?? e.openedAt;
    return t >= weekStart && t < weekEnd;
  });

  const stats = statsFor(inWeek);
  const netR = inWeek.reduce((a, e) => a + (e.rMultiple ?? 0), 0);
  const bySetup = winRateBy(inWeek, 'setupTag');

  let best: WeeklyReview['bestSetup'] = null;
  let worst: WeeklyReview['worstSetup'] = null;
  for (const e of inWeek) {
    const tag = e.setupTag ?? 'untagged';
    // Recompute per-tag net R (GroupStats carries expectancy, not the sum).
    const tagEntries = inWeek.filter((x) => (x.setupTag ?? 'untagged') === tag);
    const tagNetR = tagEntries.reduce((a, x) => a + (x.rMultiple ?? 0), 0);
    const tagNetPnl = tagEntries.reduce((a, x) => a + (x.pnl ?? 0), 0);
    const summary = { tag, netPnl: tagNetPnl, netR: tagNetR, trades: tagEntries.length };
    if (best === null || summary.netPnl > best.netPnl) best = summary;
    if (worst === null || summary.netPnl < worst.netPnl) worst = summary;
  }

  return {
    weekStart,
    weekEnd,
    trades: stats.trades,
    wins: stats.wins,
    winRate: stats.winRate,
    netPnl: stats.netPnl,
    netR,
    bestSetup: best,
    worstSetup: worst,
    bySetup,
  };
}
