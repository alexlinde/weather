const plugin = require('tailwindcss/plugin');
const { palette, typeScale, cssVariables } = require('./shared/theme/tokens');

// Every color role resolves through a CSS variable, so one class (`bg-surface`,
// `text-text-2`) switches with the color scheme. The variables are emitted below
// for `:root` (light) and `.dark:root` (dark); NativeWind maps both on native, and
// on web the `dark` class on <html> selects the dark set.
const roleColor = (role) =>
  palette.dark[role].startsWith('#')
    ? `rgb(var(--color-${role}) / <alpha-value>)`
    : `var(--color-${role})`;

const colors = Object.fromEntries(Object.keys(palette.dark).map((role) => [role, roleColor(role)]));

const fontSize = Object.fromEntries(
  Object.entries(typeScale).map(([role, [size, line]]) => [role, [`${size}px`, { lineHeight: `${line}px` }]]),
);

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,ts,jsx,tsx}', './features/**/*.{js,ts,jsx,tsx}', './shared/**/*.{js,ts,jsx,tsx}'],
  presets: [require('nativewind/preset')],
  // 'class' (not the default 'media'): with expo-router 58 async routes, scripts are
  // appended to <head> at runtime, which trips nativewind's web color-scheme observer
  // and throws in 'media' mode. The scheme is set via nativewind's `colorScheme`
  // (see shared/theme/appearance.ts), which toggles the `dark` class on web.
  darkMode: 'class',
  theme: {
    extend: {
      colors,
      fontSize,
      fontFamily: {
        mono: ['SpaceMono'],
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({ ':root': cssVariables('light') });
      addBase({ '.dark:root': cssVariables('dark') });
    }),
  ],
};
