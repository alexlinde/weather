/**
 * What radar can't see above the pin (`GET /api/radar/coverage`), kept per place
 * for the session: it hardly changes from frame to frame.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { RadarCoverageSchema, type RadarCoverage } from '@weather-cloud/shared';

import { apiFetch } from '../../shared/lib/api-client';
import type { LngLat } from './mercator';

/** While the pin is dragged nothing is asked until it rests this long. */
export const COVERAGE_DELAY_MS = 300;
const MAX_PLACES = 100;

/** The backend answers per 0.01° cell. */
export const coverageKey = (p: LngLat) => `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;

interface RadarCoverageState {
  byPlace: Record<string, RadarCoverage>;
  load: (p: LngLat) => Promise<void>;
}

export const useRadarCoverageStore = create<RadarCoverageState>((set, get) => ({
  byPlace: {},
  load: async (p) => {
    const key = coverageKey(p);
    if (get().byPlace[key]) return;
    try {
      const [lat, lon] = key.split(',');
      const coverage = RadarCoverageSchema.parse(await apiFetch('/api/radar/coverage', { lat, lon }));
      const kept = Object.entries(get().byPlace).slice(-(MAX_PLACES - 1));
      set({ byPlace: { ...Object.fromEntries(kept), [key]: coverage } });
    } catch {
      // Only an extra line on the card: asked again for the next pin.
    }
  },
}));

export function selectCoverage(p: LngLat | null) {
  return (s: RadarCoverageState): RadarCoverage | null => (p ? (s.byPlace[coverageKey(p)] ?? null) : null);
}

/** Coverage above a point, loaded once it rests; null until then. */
export function useRadarCoverage(p: LngLat | null): RadarCoverage | null {
  const key = p && coverageKey(p);
  useEffect(() => {
    if (!key) return;
    const [lat, lng] = key.split(',').map(Number);
    const timer = setTimeout(() => void useRadarCoverageStore.getState().load({ lat, lng }), COVERAGE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return useRadarCoverageStore(selectCoverage(p));
}
