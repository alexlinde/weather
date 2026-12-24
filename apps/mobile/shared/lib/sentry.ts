/**
 * Crash and error reporting (Sentry). Imported first by `app/_layout.tsx` so
 * `Sentry.init` runs before anything else.
 *
 * Off unless `EXPO_PUBLIC_SENTRY_DSN` is set at build time (eas.json sets it for
 * device builds; tests and local dev have none). Also off while the web export
 * renders in Node (no window). Expected network failures (`TimeoutError`,
 * `APIError`, caller aborts) are handled UI states and are not reported.
 * Query coordinates (`lat=` / `lon=`) are stripped from URLs in breadcrumbs,
 * spans and logs: no precise location leaves the device.
 */
import * as Sentry from '@sentry/react-native';
import { isRunningInExpoGo } from 'expo';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import {
  beforeBreadcrumb,
  beforeSend,
  beforeSendLog,
  beforeSendSpan,
  SENTRY_DSN,
} from './sentry.utils';

/** EAS Update channel of this build ("production", "preview", …); null on web / dev. */
function updateChannel(): string | null {
  if (Platform.OS === 'web') return null;
  try {
    return Updates.channel || null;
  } catch {
    return null;
  }
}

let started = false;

/** Initialise Sentry once. No DSN, or the web export's Node render, → disabled. */
export function initSentry(): void {
  if (started || !SENTRY_DSN) return;
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  started = true;
  const native = Platform.OS !== 'web';
  const expoGo = isRunningInExpoGo();

  Sentry.init({
    dsn: SENTRY_DSN,
    // Release / dist: SDK defaults (native bundle id @ version + build, matching
    // the EAS upload); OTA updates are tagged with expo.updates.update_id.
    environment: __DEV__ ? 'development' : (updateChannel() ?? 'production'),
    sendDefaultPii: false,
    // Every navigation: a handful of testers. Lower it before a wide release.
    tracesSampleRate: 1.0,
    // No sentry-trace / baggage headers on requests (no distributed tracing
    // yet; on web they would also force CORS preflights). To link app and
    // backend traces, list the API base URL here.
    tracePropagationTargets: [],
    enableLogs: true,
    // Session replay (native only): only the ~minute before an error, text,
    // images and vectors masked (the SDK defaults).
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: native ? 1.0 : 0,
    integrations: [
      Sentry.expoRouterIntegration({ enableTimeToInitialDisplay: native && !expoGo }),
      ...(native ? [Sentry.mobileReplayIntegration()] : []),
    ],
    enableNativeFramesTracking: native && !expoGo,
    beforeSend,
    beforeBreadcrumb,
    beforeSendSpan,
    beforeSendLog,
  });
}

initSentry();
