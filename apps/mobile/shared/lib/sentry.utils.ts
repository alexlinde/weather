/**
 * Sentry event filters (pure; no SDK import, so tests need no mock). Used by
 * `sentry.ts`: drop expected network failures, strip query coordinates.
 */
import type { ReactNativeOptions } from '@sentry/react-native';
import { APIError, TimeoutError } from './fetchWithTimeout';

export const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN ?? '';

/** Error names that are handled UI states, never bugs (see fetchWithTimeout.ts). */
const EXPECTED_ERROR_NAMES = new Set(['TimeoutError', 'APIError', 'AbortError']);

/** True for the expected network failures the app already shows as UI states. */
export function isExpectedNetworkError(err: unknown): boolean {
  if (err instanceof TimeoutError || err instanceof APIError) return true;
  return err instanceof Error && EXPECTED_ERROR_NAMES.has(err.name);
}

const COORD_PARAM = /([?&](?:lat|lon|lng|latitude|longitude|north|south|east|west)\d?=)[^&#\s"']*/gi;

/** Replace coordinate query values in a URL or message with `x`. */
export function scrubCoords(s: string): string {
  return s.replace(COORD_PARAM, '$1x');
}

function scrubRecord(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === 'string') data[k] = scrubCoords(v);
  }
}

type BeforeSend = NonNullable<ReactNativeOptions['beforeSend']>;
type BeforeBreadcrumb = NonNullable<ReactNativeOptions['beforeBreadcrumb']>;
type BeforeSendSpan = NonNullable<ReactNativeOptions['beforeSendSpan']>;
type BeforeSendLog = NonNullable<ReactNativeOptions['beforeSendLog']>;

export const beforeSend: BeforeSend = (event, hint) => {
  if (isExpectedNetworkError(hint.originalException)) return null;
  const types = event.exception?.values?.map((v) => v.type) ?? [];
  if (types.length > 0 && types.every((t) => t !== undefined && EXPECTED_ERROR_NAMES.has(t))) {
    return null;
  }
  if (event.request?.url) event.request.url = scrubCoords(event.request.url);
  if (event.request?.query_string && typeof event.request.query_string === 'string') {
    event.request.query_string = scrubCoords(`?${event.request.query_string}`).slice(1);
  }
  return event;
};

export const beforeBreadcrumb: BeforeBreadcrumb = (crumb) => {
  if (crumb.message) crumb.message = scrubCoords(crumb.message);
  scrubRecord(crumb.data);
  return crumb;
};

export const beforeSendSpan: BeforeSendSpan = (span) => {
  if (span.description) span.description = scrubCoords(span.description);
  scrubRecord(span.data as Record<string, unknown> | undefined);
  return span;
};

export const beforeSendLog: BeforeSendLog = (log) => {
  if (typeof log.message === 'string') log.message = scrubCoords(log.message);
  return log;
};
