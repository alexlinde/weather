/**
 * Push alerts: the persisted on/off switch and Expo token, plus the
 * registration flow. Permission is requested only from `enable()` (the
 * switch), never on launch; `sync()` (launch and location changes) only reads
 * the current permission.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getPersistStorage } from '../../shared/lib/persist-storage';
import { useLocationsStore } from '../locations/locations.store';
import { registerPush, sendTestPush, unregisterPush } from './push.api';
import { pushSignature, toPushLocations } from './push.utils';
import {
  PUSH_SUPPORTED,
  devicePlatform,
  getPermission,
  getProjectId,
  getPushToken,
  isPhysicalDevice,
} from './pushDevice';

export const PUSH_STORAGE_KEY = 'weather.push';

/** Register again after this long even if nothing changed: the backend expires devices it hasn't heard from (90 days). */
export const PUSH_RENEW_MS = 24 * 60 * 60 * 1000;

/** Why push can't be used at all on this build/device, or null if it can. */
export type PushUnavailable = 'unsupported' | 'no-project' | 'not-device';

export type PushStatus =
  | 'off'
  | 'working'
  | 'enabled'
  | 'denied'
  | 'error'
  | PushUnavailable;

export type TestState = 'idle' | 'sending' | 'sent' | 'error';

interface PersistedPush {
  enabled: boolean;
  token: string | null;
}

export interface PushState extends PersistedPush {
  hasHydrated: boolean;
  status: PushStatus;
  error: string | null;
  testState: TestState;
  testError: string | null;
  /** Locations signature last registered with the backend this session. */
  syncedSignature: string | null;
  /** When that was (epoch ms; this session). */
  syncedAt: number;

  /** Switch on: ask for permission, get the token, register all saved locations. */
  enable: () => Promise<void>;
  /** Switch off: unregister (best effort) and forget the token. */
  disable: () => Promise<void>;
  /** Re-register if enabled and the locations (or token) changed, or after `PUSH_RENEW_MS`. Never prompts. */
  sync: () => Promise<void>;
  sendTest: () => Promise<void>;
}

export function pushUnavailable(): PushUnavailable | null {
  if (!PUSH_SUPPORTED) return 'unsupported';
  if (!getProjectId()) return 'no-project';
  if (!isPhysicalDevice()) return 'not-device';
  return null;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// One registration at a time; a sync requested meanwhile runs once afterwards.
let running: Promise<void> | null = null;
let rerun = false;

export const usePushStore = create<PushState>()(
  persist(
    (set, get) => {
      async function register(request: boolean): Promise<void> {
        const unavailable = pushUnavailable();
        if (unavailable) {
          set({ enabled: false, status: unavailable, error: null });
          return;
        }
        const wasEnabled = get().status === 'enabled';
        set({ status: 'working', error: null });
        try {
          const permission = await getPermission(request);
          if (permission !== 'granted') {
            const { token } = get();
            set({ enabled: false, status: 'denied', token: null, syncedSignature: null });
            if (token) void unregisterPush(token).catch(() => undefined);
            return;
          }
          const token = await getPushToken(getProjectId() as string);
          const locations = toPushLocations(useLocationsStore.getState().locations);
          const signature = pushSignature(locations);
          const prev = get();
          if (!prev.enabled) return; // switched off meanwhile
          const fresh = Date.now() - prev.syncedAt < PUSH_RENEW_MS;
          if (prev.token === token && prev.syncedSignature === signature && wasEnabled && fresh) {
            set({ status: 'enabled' });
            return;
          }
          await registerPush({ token, platform: devicePlatform(), locations });
          if (!get().enabled) {
            void unregisterPush(token).catch(() => undefined);
            return;
          }
          if (prev.token && prev.token !== token) {
            void unregisterPush(prev.token).catch(() => undefined);
          }
          set({ token, status: 'enabled', error: null, syncedSignature: signature, syncedAt: Date.now() });
        } catch (err) {
          // Keep `enabled`: a transient failure is retried on the next sync.
          set({ status: 'error', error: message(err), syncedSignature: null });
        }
      }

      function runExclusive(request: boolean): Promise<void> {
        if (running) {
          rerun = true;
          return running;
        }
        running = (async () => {
          try {
            await register(request);
            while (rerun && get().enabled) {
              rerun = false;
              await register(false);
            }
          } finally {
            rerun = false;
            running = null;
          }
        })();
        return running;
      }

      return {
        enabled: false,
        token: null,
        hasHydrated: false,
        status: 'off',
        error: null,
        testState: 'idle',
        testError: null,
        syncedSignature: null,
        syncedAt: 0,

        enable: async () => {
          set({ enabled: true, testState: 'idle', testError: null });
          await runExclusive(true);
        },

        disable: async () => {
          const { token } = get();
          set({
            enabled: false,
            token: null,
            status: 'off',
            error: null,
            syncedSignature: null,
            testState: 'idle',
            testError: null,
          });
          if (token) {
            try {
              await unregisterPush(token);
            } catch {
              // Best effort: the backend also drops tokens Expo reports as unregistered.
            }
          }
        },

        sync: async () => {
          if (!get().enabled) return;
          await runExclusive(false);
        },

        sendTest: async () => {
          const { token, status } = get();
          if (!token || status !== 'enabled') return;
          set({ testState: 'sending', testError: null });
          try {
            await sendTestPush(token);
            set({ testState: 'sent' });
          } catch (err) {
            set({ testState: 'error', testError: message(err) });
          }
        },
      };
    },
    {
      name: PUSH_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(getPersistStorage),
      partialize: (s): PersistedPush => ({ enabled: s.enabled, token: s.token }),
      merge: (persisted, current) => {
        const p = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as Partial<
          Record<keyof PersistedPush, unknown>
        >;
        return {
          ...current,
          enabled: p.enabled === true,
          token: typeof p.token === 'string' && p.token ? p.token : null,
        };
      },
      onRehydrateStorage: () => () => {
        usePushStore.setState({ hasHydrated: true });
      },
    },
  ),
);

/** Test helper. */
export function _resetPushQueue(): void {
  running = null;
  rerun = false;
}
