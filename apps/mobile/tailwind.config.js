/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,ts,jsx,tsx}', './features/**/*.{js,ts,jsx,tsx}', './shared/**/*.{js,ts,jsx,tsx}'],
  presets: [require('nativewind/preset')],
  // 'class' (not the default 'media'): with expo-router 58 async routes, scripts are
  // appended to <head> at runtime, which trips nativewind's web color-scheme observer
  // and throws in 'media' mode. The app is always dark and uses no `dark:` variants.
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: '#080808',
        surface: '#111111',
        border: '#1e1e1e',
        accent: '#f5c842',
        'text-primary': '#ffffff',
        'text-secondary': '#888888',
        'text-muted': '#444444',
      },
      fontFamily: {
        mono: ['SpaceMono'],
      },
    },
  },
  plugins: [],
};
