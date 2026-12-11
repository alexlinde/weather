import type { NowcastResponse, NowcastStep } from '@weather-cloud/shared';

/** Test fixture: a dry start with rain arriving at 15 min. */
export function makeNowcast(overrides: Partial<NowcastResponse> = {}): NowcastResponse {
  const steps: NowcastStep[] = Array.from({ length: 13 }, (_, i) => {
    const minutes = i * 5;
    if (minutes < 15) return { minutes, dbz: null, probability: 0, intensity: 'none' };
    if (minutes < 40) return { minutes, dbz: 32, probability: 0.8, intensity: 'moderate' };
    return { minutes, dbz: 44, probability: 0.9, intensity: 'heavy' };
  });
  return {
    issued: '2026-12-09T20:17:00Z',
    frame_timestamp: '2026-12-09T20:14:36Z',
    lat: 38.5,
    lon: -98,
    step_min: 5,
    horizon_min: 60,
    steps,
    precip_type: 'rain',
    summary: 'Rain starting in ~13 min',
    ...overrides,
  };
}
