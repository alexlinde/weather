/**
 * Radar readout state: the dropped pin and (web) hover position, as lng/lat.
 * Not persisted: a pin is a transient inspection tool.
 *
 * Every `RadarSurface` creates its own store (`createRadarReadoutStore`) and
 * provides it through `RadarReadoutProvider`. Hover is always per view. The pin
 * is per view by default; with `{ sharedPin: true }` it lives in the shared
 * radar view state (`radarView.store.ts`), so a pin dropped on the dashboard map
 * carries over to the radar screen and back. Outside a provider, hooks fall back
 * to `defaultRadarReadoutStore` (tests, stray use).
 */
import { createContext, createElement, useContext, type ReactNode } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';

import { useRadarViewStore } from './radarView.store';

export interface ReadoutPoint {
  lng: number;
  lat: number;
}

export interface RadarReadoutState {
  pin: ReadoutPoint | null;
  hover: ReadoutPoint | null;
  setPin: (p: ReadoutPoint) => void;
  clearPin: () => void;
  setHover: (p: ReadoutPoint | null) => void;
}

export type RadarReadoutStore = StoreApi<RadarReadoutState>;

export function createRadarReadoutStore(opts?: { sharedPin?: boolean }): RadarReadoutStore {
  if (opts?.sharedPin) {
    const shared = useRadarViewStore;
    return createStore<RadarReadoutState>((set) => ({
      pin: shared.getState().pin,
      hover: null,
      setPin: (p) => shared.getState().setPin(p),
      clearPin: () => shared.getState().clearPin(),
      setHover: (p) => set({ hover: p ? { lng: p.lng, lat: p.lat } : null }),
    }));
  }
  return createStore<RadarReadoutState>((set) => ({
    pin: null,
    hover: null,
    setPin: (p) => set({ pin: { lng: p.lng, lat: p.lat } }),
    clearPin: () => set({ pin: null }),
    setHover: (p) => set({ hover: p ? { lng: p.lng, lat: p.lat } : null }),
  }));
}

/**
 * Mirror the shared pin into a view's store (created with `sharedPin`) while
 * the view is mounted. Returns the unsubscribe.
 */
export function linkSharedPin(store: RadarReadoutStore): () => void {
  store.setState({ pin: useRadarViewStore.getState().pin });
  return useRadarViewStore.subscribe((s, prev) => {
    if (s.pin !== prev.pin) store.setState({ pin: s.pin });
  });
}

export const defaultRadarReadoutStore: RadarReadoutStore = createRadarReadoutStore();

const RadarReadoutContext = createContext<RadarReadoutStore>(defaultRadarReadoutStore);

export function RadarReadoutProvider({ store, children }: { store: RadarReadoutStore; children: ReactNode }) {
  return createElement(RadarReadoutContext.Provider, { value: store }, children);
}

/** The readout store of the enclosing radar view. */
export function useRadarReadoutStoreApi(): RadarReadoutStore {
  return useContext(RadarReadoutContext);
}

/** Select from the enclosing radar view's readout store. */
export function useRadarReadoutStore<T>(selector: (s: RadarReadoutState) => T): T {
  return useStore(useContext(RadarReadoutContext), selector);
}
