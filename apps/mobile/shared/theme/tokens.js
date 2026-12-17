/**
 * Design tokens: the single source of truth for theme colors and the type scale.
 *
 * Plain CommonJS so that `tailwind.config.js` (loaded by Node / NativeWind's Metro
 * transformer) and the app (`shared/theme/theme.ts`) read the same values.
 * Components use the role classes (`bg-surface`, `text-text-2`, `text-body`, ...) or
 * `useTheme()`; never hex values. Contrast ratios are recorded in
 * docs/PLAN-ui-redesign.md (Visual system).
 */

/** Color roles per scheme. Text roles are >= 4.5:1 on bg, surface and surface-2. */
const palette = {
  dark: {
    bg: '#0b0d10',
    surface: '#15181d',
    'surface-2': '#1d2127',
    scrim: 'rgba(11,13,16,0.78)',
    border: '#2a2f37',
    'text-1': '#f2f4f7',
    'text-2': '#a9b1bc',
    'text-3': '#8a929e',
    accent: '#f5c842',
    'on-accent': '#0b0d10',
    precip: '#5aa9ff',
    danger: '#ff6b6b',
    warning: '#f0a63c',
  },
  light: {
    bg: '#f6f7f9',
    surface: '#ffffff',
    'surface-2': '#eef0f3',
    scrim: 'rgba(255,255,255,0.85)',
    border: '#d9dde3',
    'text-1': '#0f1215',
    'text-2': '#4a525c',
    'text-3': '#5f6773',
    accent: '#8a6200',
    'on-accent': '#ffffff',
    precip: '#1462c2',
    danger: '#c62828',
    warning: '#9c5200',
  },
};

/** Type scale (pt): [fontSize, lineHeight]. Minimum 12 anywhere. */
const typeScale = {
  display: [56, 60],
  title: [20, 26],
  headline: [17, 22],
  body: [15, 20],
  label: [13, 18],
  caption: [12, 16],
};

/** Font settings. Text uses the platform system sans (no family set); numbers use tabular figures. */
const fonts = {
  tabularNums: ['tabular-nums'],
};

/** "#rrggbb" -> "r g b" (for `rgb(var(--x) / <alpha-value>)`); other values pass through. */
function toChannels(value) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  if (!m) return value;
  return [m[1], m[2], m[3]].map((h) => parseInt(h, 16)).join(' ');
}

/** CSS custom properties for one scheme, e.g. { '--color-bg': '11 13 16', ... }. */
function cssVariables(scheme) {
  const out = {};
  for (const [role, value] of Object.entries(palette[scheme])) {
    out[`--color-${role}`] = toChannels(value);
  }
  return out;
}

module.exports = { palette, typeScale, fonts, cssVariables, toChannels };
