import type { PushStatus } from './push.store';

const UNAVAILABLE_TEXT: Readonly<Record<string, string>> = {
  'no-project': 'Push is not configured for this build: run `eas init`, then rebuild the app.',
  'not-device': 'Push notifications need a physical device (not a simulator).',
};

/** Settings line under the push switch for each state (null: say nothing). */
export function pushStatusText(status: PushStatus, count: number, error: string | null): string | null {
  switch (status) {
    case 'working':
      return 'Setting up…';
    case 'enabled':
      return count === 0
        ? 'On. No saved location has coordinates yet.'
        : `On for ${count} location${count === 1 ? '' : 's'}.`;
    case 'denied':
      return 'Notifications are blocked for this app. Allow them in Settings, then turn this on again.';
    case 'error':
      return `Could not register: ${error ?? 'unknown error'}`;
    case 'no-project':
    case 'not-device':
      return UNAVAILABLE_TEXT[status];
    default:
      return null;
  }
}

/** Error-like states are shown in the danger color. */
export function isPushStatusProblem(status: PushStatus): boolean {
  return status === 'error' || status === 'denied';
}
