/**
 * What the Settings footer shows about the running app: version, build, commit, and which
 * JS bundle is running (an EAS Update or the one built into the binary). Pure formatting;
 * `appVersion.ts` reads the values from expo-constants / expo-updates.
 */

export interface AppVersionInfo {
  /** app.json `expo.version` ("1.3.0"). */
  version: string | null;
  /** Native build number (CFBundleVersion); null on web. */
  build: string | null;
  /** Short git sha baked in at bundle time (`EXPO_PUBLIC_GIT_SHA`); null when not set. */
  commit: string | null;
  /** Running on web (no OTA updates there). */
  web: boolean;
  /** A development bundle (Metro). */
  dev: boolean;
  /** expo-updates is active (release build on a device). */
  updatesEnabled: boolean;
  /** Running the bundle embedded in the binary rather than a downloaded update. */
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  createdAt: Date | null;
  channel: string | null;
}

/** "Wx 1.3.0 (build 14) · d9e3b57". */
export function versionLine(info: AppVersionInfo): string {
  let line = `Wx ${info.version ?? '?'}`;
  if (info.build) line += ` (build ${info.build})`;
  if (info.commit) line += ` · ${info.commit}`;
  return line;
}

/** "Dec 17, 3:31 PM" (local time; `locale` / `timeZone` for tests). */
export function formatUpdateTime(date: Date, locale?: string, timeZone?: string): string {
  return date
    .toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone })
    .replace(/[\u202f\u00a0]/g, ' ');
}

/**
 * Second footer line: "Update 01a2870d · Dec 17, 3:31 PM", "Built-in",
 * "Development" (dev bundle) or "Updates off"; null on web.
 */
export function updateLine(info: AppVersionInfo, formatTime: (d: Date) => string = (d) => formatUpdateTime(d)): string | null {
  if (info.web) return null;
  if (info.dev) return 'Development';
  if (!info.updatesEnabled) return 'Updates off';
  const parts: string[] = [];
  if (info.isEmbeddedLaunch || !info.updateId) {
    parts.push('Built-in');
  } else {
    parts.push(`Update ${info.updateId.slice(0, 8)}`);
    if (info.createdAt) parts.push(formatTime(info.createdAt));
  }
  return parts.join(' · ');
}

/** Last footer line, on its own: the update channel as an environment name ("Production"); null when there is none. */
export function environmentLine(info: AppVersionInfo): string | null {
  if (info.web || info.dev || !info.updatesEnabled || !info.channel) return null;
  return info.channel.charAt(0).toUpperCase() + info.channel.slice(1);
}

/** Check for update is offered only where an OTA can actually be fetched. */
export function canCheckForUpdates(info: AppVersionInfo): boolean {
  return !info.web && !info.dev && info.updatesEnabled;
}

export type UpdateCheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'up-to-date' }
  | { kind: 'downloading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string };

export function isUpdateBusy(s: UpdateCheckState): boolean {
  return s.kind === 'checking' || s.kind === 'downloading';
}

/** The button row's label for each state. */
export function updateActionLabel(s: UpdateCheckState): string {
  switch (s.kind) {
    case 'checking':
      return 'Checking for update…';
    case 'downloading':
      return 'Downloading update…';
    case 'ready':
      return 'Restart to apply update';
    default:
      return 'Check for update';
  }
}

/** Short result shown beside / under the button; null when there is nothing to say. */
export function updateStatusText(s: UpdateCheckState): string | null {
  switch (s.kind) {
    case 'up-to-date':
      return 'Up to date';
    case 'ready':
      return 'Downloaded';
    case 'error':
      return `Couldn't check: ${s.message}`;
    default:
      return null;
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return 'unknown error';
}
