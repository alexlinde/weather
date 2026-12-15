import { create } from 'zustand';

/** Foreground location permission; `unknown` until first checked (or when the platform can't say). */
export type LocationPermission = 'unknown' | 'undetermined' | 'granted' | 'denied';

interface CurrentLocationState {
  permission: LocationPermission;
  /** Permission has been checked at least once this session. */
  checked: boolean;
  /** A fix is being acquired. */
  locating: boolean;
  /** The last fix attempt failed (permission granted, no position). */
  error: string | null;
}

/** Session state (not persisted) of the device location, for UI: permission, locating, last error. */
export const useCurrentLocationStore = create<CurrentLocationState>()(() => ({
  permission: 'unknown',
  checked: false,
  locating: false,
  error: null,
}));
