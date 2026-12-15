// Sentry's Expo config wraps expo's getDefaultConfig (Debug IDs for source maps);
// NativeWind wraps the result.
const { getSentryExpoConfig } = require('@sentry/react-native/metro');
const { withNativeWind } = require('nativewind/metro');

const config = getSentryExpoConfig(__dirname, {
  // Web: no Sentry replay or feedback widget (replay is native-only here).
  includeWebReplay: false,
  includeWebFeedback: false,
});

module.exports = withNativeWind(config, { input: './global.css' });
