/**
 * Radar readout state: the dropped pin and (web) hover position, as lng/lat.
 * Not persisted: a pin is a transient inspection tool.
 *
 * State is scoped per radar view: every `RadarSurface` creates its own store
 * (`createRadarReadoutStore`) and provides it through `RadarReadoutProvider`, so
 * a pin dropped on the fullscreen map never shows on the dashboard map. Outside
 * a provider, hooks fall back to `defaultRadarReadoutStore` (tests, stray use).
 */
import { createContext, createElement, useContext, type ReactNode } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';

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

export function createRadarReadoutStore(): RadarReadoutStore {
  return createStore<RadarReadoutState>((set) => ({
    pin: null,
    hover: null,
    setPin: (p) => set({ pin: { lng: p.lng, lat: p.lat } }),
    clearPin: () => set({ pin: null }),
    setHover: (p) => set({ hover: p ? { lng: p.lng, lat: p.lat } : null }),
  }));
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
