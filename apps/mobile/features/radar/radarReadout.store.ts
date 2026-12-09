/**
 * Radar readout state: the dropped pin and (web) hover position, as lng/lat.
 * Not persisted: a pin is a transient inspection tool.
 */
import { create } from 'zustand';

export interface ReadoutPoint {
  lng: number;
  lat: number;
}

interface RadarReadoutState {
  pin: ReadoutPoint | null;
  hover: ReadoutPoint | null;
  setPin: (p: ReadoutPoint) => void;
  clearPin: () => void;
  setHover: (p: ReadoutPoint | null) => void;
}

export const useRadarReadoutStore = create<RadarReadoutState>((set) => ({
  pin: null,
  hover: null,
  setPin: (p) => set({ pin: { lng: p.lng, lat: p.lat } }),
  clearPin: () => set({ pin: null }),
  setHover: (p) => set({ hover: p ? { lng: p.lng, lat: p.lat } : null }),
}));
