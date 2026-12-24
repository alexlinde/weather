import * as Sentry from '@sentry/react-native';

import { scrubCoords } from '../lib/sentry.utils';

/** Report a failed share: the module and the error text only (no location, no image). */
export function reportShareError(title: string, err: unknown): void {
  const reason = scrubCoords(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  Sentry.captureException(new Error(`Share image failed (${title}): ${reason}`));
}
