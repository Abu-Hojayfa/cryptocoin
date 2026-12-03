/**
 * Shade-based theme system — CryptoCoin v2 (SPEC.md §10)
 *
 * One seed colour -> a full HSL shade ramp (50–950) -> every UI and chart
 * token. No hardcoded hex values anywhere else in the app.
 */

export interface ShadeRamp {
  50: string; 100: string; 200: string; 300: string; 400: string; 500: string;
  600: string; 700: string; 800: string; 900: string; 950: string;
}

export interface ThemeTokens {
  name: string;
  mode: 'dark' | 'light';
  // surfaces
  bg: string; surface: string; raised: string; border: string;
  // text
  text: string; textSecondary: string; textFaint: string;
  // brand + market
  accent: string; accentSoft: string;
  up: string; down: string; warning: string;
  // chart
  chartBg: string; grid: string; crosshair: string;
  candleUp: CandleColors; candleDown: CandleColors;
  volumeUp: string; volumeDown: string;
  equityLine: string;
}

/**
 * Candle colours are three independent parts per direction — body, border
 * and wick — exactly like TradingView's Settings → Symbol → Candles panel.
 * A theme sets all three; the user can override any one of them in the
 * chart settings, and the override wins over the theme.
 */
export interface CandleColors {
  body: string;
  border: string;
  wick: string;
}

export interface ChartAppearance {
  candles: {
    up: CandleColors;
    down: CandleColors;
    showBody: boolean;
    showBorders: boolean;
    showWick: boolean;
    /** Colour each bar by comparing its close to the previous close,
     *  instead of its own open — TradingView's toggle of the same name. */
    colorBarsBasedOnPreviousClose: boolean;
  };
  /** 'default' = per-symbol precision from the data layer (SPEC.md §13). */
  precision: 'default' | 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /** Chart clock, e.g. 'America/New_York', 'Asia/Dhaka', 'UTC'. */
  timezone: string;
}

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

// Lightness curve for the ramp: seed colour sits at 500.
const LIGHTNESS: Record<number, number> = {
  50: 97, 100: 93, 200: 86, 300: 76, 400: 64, 500: 52,
  600: 44, 700: 36, 800: 28, 900: 20, 950: 13,
};

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const n = hex.replace('#', '');
  const r = parseInt(n.slice(0, 2), 16) / 255;
  const g = parseInt(n.slice(2, 4), 16) / 255;
  const b = parseInt(n.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s: s * 100, l: l * 100 };
}

export function hsl(h: number, s: number, l: number, a = 1): string {
  return a === 1
    ? `hsl(${Math.round(h)}, ${Math.round(s)}%, ${Math.round(l)}%)`
    : `hsla(${Math.round(h)}, ${Math.round(s)}%, ${Math.round(l)}%, ${a})`;
}

/** Build a 50–950 ramp from one seed hex. Saturation eases off at the extremes. */
export function buildRamp(seedHex: string): ShadeRamp {
  const { h, s } = hexToHsl(seedHex);
  const ramp = {} as ShadeRamp;
  for (const step of STEPS) {
    const l = LIGHTNESS[step] ?? 52;
    const sat = step <= 100 ? s * 0.55 : step >= 900 ? s * 0.8 : s;
    ramp[step] = hsl(h, Math.min(sat, 100), l);
  }
  return ramp;
}

export interface ThemePreset {
  name: string;
  mode: 'dark' | 'light';
  seed: string;   // brand seed
  upSeed: string; // candle / positive seed
  downSeed: string;
  /** Optional per-part candle overrides. Anything left out is derived
   *  from the up/down ramps: body = 500, border = 600, wick = 600. */
  candleUp?: Partial<CandleColors>;
  candleDown?: Partial<CandleColors>;
}

function candleColors(ramp: ShadeRamp, override?: Partial<CandleColors>): CandleColors {
  return {
    body: override?.body ?? ramp[500],
    border: override?.border ?? ramp[600],
    wick: override?.wick ?? ramp[600],
  };
}

export const THEME_PRESETS: ThemePreset[] = [
  { name: 'Governor Purple',  mode: 'dark',  seed: '#7F5DF0', upSeed: '#37E39F', downSeed: '#F6465D' },
  { name: 'Midnight Terminal', mode: 'dark', seed: '#F5A623', upSeed: '#37E39F', downSeed: '#F6465D' },
  { name: 'Emerald',          mode: 'dark',  seed: '#10B981', upSeed: '#34D399', downSeed: '#FB7185' },
  { name: 'Ocean',            mode: 'dark',  seed: '#3B82F6', upSeed: '#2DD4BF', downSeed: '#F87171' },
  { name: 'Paper Light',      mode: 'light', seed: '#7F5DF0', upSeed: '#0ECB81', downSeed: '#F6465D' },
];

export function buildTheme(preset: ThemePreset): ThemeTokens {
  const brand = buildRamp(preset.seed);
  const up = buildRamp(preset.upSeed);
  const down = buildRamp(preset.downSeed);
  const dark = preset.mode === 'dark';

  // Neutral surfaces are the brand ramp pushed almost to grey:
  // same hue family, very low saturation — this is what makes a theme
  // feel like one colour world instead of purple-on-black.
  const { h } = hexToHsl(preset.seed);
  const n = (l: number, a = 1) => hsl(h, dark ? 14 : 18, l, a);

  return {
    name: preset.name,
    mode: preset.mode,
    bg:            dark ? n(7)  : n(97),
    surface:       dark ? n(11) : n(100),
    raised:        dark ? n(16) : n(93),
    border:        dark ? n(22) : n(86),
    text:          dark ? n(95) : n(12),
    textSecondary: dark ? n(68) : n(38),
    textFaint:     dark ? n(48) : n(58),
    accent:        brand[500],
    accentSoft:    dark ? brand[900] : brand[100],
    up:            up[500],
    down:          down[500],
    warning:       hsl(38, 92, 55),
    chartBg:       dark ? n(8)  : n(99),
    grid:          dark ? n(16, 0.6) : n(88, 0.8),
    crosshair:     dark ? n(55, 0.8) : n(45, 0.8),
    candleUp:      candleColors(up, preset.candleUp),
    candleDown:    candleColors(down, preset.candleDown),
    volumeUp:      hsl(hexToHsl(preset.upSeed).h, 70, 50, 0.45),
    volumeDown:    hsl(hexToHsl(preset.downSeed).h, 70, 50, 0.45),
    equityLine:    brand[400],
  };
}

export const THEMES: ThemeTokens[] = THEME_PRESETS.map(buildTheme);
export const DEFAULT_THEME = THEMES[0]; // Governor Purple — v1's identity, kept

/**
 * Default chart appearance for a theme — the starting state of the
 * Settings → Symbol panel (Candles / Precision / Timezone).
 * User edits to this object are persisted per device and override the theme.
 */
export function defaultChartAppearance(theme: ThemeTokens, timezone = 'Asia/Dhaka'): ChartAppearance {
  return {
    candles: {
      up: theme.candleUp,
      down: theme.candleDown,
      showBody: true,
      showBorders: true,
      showWick: true,
      colorBarsBasedOnPreviousClose: false,
    },
    precision: 'default',
    timezone,
  };
}
