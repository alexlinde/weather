/**
 * Pressure tendency: the 7-day history is daily max/min only, so a 3-hour
 * tendency cannot be derived from it. Instead the app logs each station's
 * observed pressure (normalized to hPa) as observations arrive and compares
 * the latest with one 1-3.5 h older. Persisted (a short log per station) so
 * the trend is available soon after reopening the app.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getPersistStorage } from '../../shared/lib/persist-storage';
import { imperialMeasures, type Units } from './weather.utils';

export const PRESSURE_TREND_STORAGE_KEY = 'weather.pressureLog';
/** Samples older than this are dropped. */
export const PRESSURE_LOG_MAX_AGE_S = 4 * 3600;
/** |Δ| below this (hPa per 3 h) reads as steady. */
export const STEADY_HPA_PER_3H = 0.5;
const MIN_SPAN_S = 3600;
const MAX_SPAN_S = 3.5 * 3600;
const MAX_STATIONS = 20;
const IN_HG_TO_HPA = 33.8639;

export interface PressureSample {
  /** Observation epoch (s). */
  t: number;
  hPa: number;
}

export type PressureTrendDir = 'rising' | 'falling' | 'steady';

export interface PressureTrend {
  dir: PressureTrendDir;
  /** Change scaled to 3 hours, hPa. */
  hPaPer3h: number;
}

export function toHPa(value: number, units: Units): number {
  return imperialMeasures(units) ? value * IN_HG_TO_HPA : value;
}

/** Add a sample (deduped by time, sorted, trimmed to the max age). */
export function addSample(samples: readonly PressureSample[], s: PressureSample): PressureSample[] {
  const out = samples.filter((x) => x.t !== s.t);
  out.push(s);
  out.sort((a, b) => a.t - b.t);
  const newest = out[out.length - 1].t;
  return out.filter((x) => newest - x.t <= PRESSURE_LOG_MAX_AGE_S);
}

/**
 * Tendency from the latest sample against the oldest one 1-3.5 h before it,
 * scaled to 3 h. Null without such a pair.
 */
export function pressureTendency(samples: readonly PressureSample[]): PressureTrend | null {
  if (samples.length < 2) return null;
  const latest = samples[samples.length - 1];
  const ref = samples.find((x) => {
    const dt = latest.t - x.t;
    return dt >= MIN_SPAN_S && dt <= MAX_SPAN_S;
  });
  if (!ref) return null;
  const hPaPer3h = ((latest.hPa - ref.hPa) / (latest.t - ref.t)) * 3 * 3600;
  const dir: PressureTrendDir =
    Math.abs(hPaPer3h) < STEADY_HPA_PER_3H ? 'steady' : hPaPer3h > 0 ? 'rising' : 'falling';
  return { dir, hPaPer3h };
}

interface PressureTrendState {
  byStation: Record<string, PressureSample[]>;
  record: (stationId: string, epochS: number | null | undefined, pressure: number | null, units: Units) => void;
}

export const usePressureTrendStore = create<PressureTrendState>()(
  persist(
    (set, get) => ({
      byStation: {},
      record: (stationId, epochS, pressure, units) => {
        if (epochS == null || pressure === null || !Number.isFinite(pressure)) return;
        const prev = get().byStation[stationId] ?? [];
        if (prev.some((x) => x.t === epochS)) return;
        const next = { ...get().byStation, [stationId]: addSample(prev, { t: epochS, hPa: toHPa(pressure, units) }) };
        // Keep the most recently updated stations only.
        const ids = Object.keys(next);
        if (ids.length > MAX_STATIONS) {
          ids
            .sort((a, b) => (next[a].at(-1)?.t ?? 0) - (next[b].at(-1)?.t ?? 0))
            .slice(0, ids.length - MAX_STATIONS)
            .forEach((id) => delete next[id]);
        }
        set({ byStation: next });
      },
    }),
    {
      name: PRESSURE_TREND_STORAGE_KEY,
      storage: createJSONStorage(() => getPersistStorage()),
      partialize: (s) => ({ byStation: s.byStation }),
      merge: (persisted, current) => {
        const b = (persisted as { byStation?: unknown } | undefined)?.byStation;
        return { ...current, byStation: b && typeof b === 'object' ? (b as Record<string, PressureSample[]>) : {} };
      },
    },
  ),
);
