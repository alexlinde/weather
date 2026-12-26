import { z } from 'zod';

// ---------------------------------------------------------------------------
// Radar nowcast (GET /api/radar/nowcast) — mirrors backend/nowcast.py
// ---------------------------------------------------------------------------

export const NowcastIntensitySchema = z.enum(['none', 'light', 'moderate', 'heavy']);
export type NowcastIntensity = z.infer<typeof NowcastIntensitySchema>;

export const NowcastPrecipTypeSchema = z.enum(['rain', 'snow', 'hail', 'mix']);
export type NowcastPrecipType = z.infer<typeof NowcastPrecipTypeSchema>;

export const NowcastStepSchema = z.object({
  /** Lead time in minutes from the radar frame. */
  minutes: z.number().int(),
  /** Representative reflectivity (dBZ); null = no echo. */
  dbz: z.number().nullable(),
  /** Fraction (0-1) of the neighbourhood with precipitation. */
  probability: z.number(),
  intensity: NowcastIntensitySchema,
});
export type NowcastStep = z.infer<typeof NowcastStepSchema>;

/** What radar can't see above a point (GET /api/radar/coverage) — mirrors backend/coverage.py. Heights in metres above sea level. */
export const RadarCoverageSchema = z.object({
  ground_m: z.number(),
  /** Lowest height a radar covers; null = none does. */
  lowest_m: z.number().nullable(),
  /** Depth of the uncovered layer above the ground; null = all of it. */
  gap_m: z.number().nullable(),
  freezing_m: z.number().nullable(),
  /** Precipitation could fall here without showing on radar. */
  may_miss_precip: z.boolean(),
});
export type RadarCoverage = z.infer<typeof RadarCoverageSchema>;

export const NowcastResponseSchema = z.object({
  issued: z.string(),
  frame_timestamp: z.string(),
  lat: z.number(),
  lon: z.number(),
  step_min: z.number().int(),
  horizon_min: z.number().int(),
  steps: z.array(NowcastStepSchema),
  precip_type: NowcastPrecipTypeSchema.nullable(),
  summary: z.string(),
  coverage: RadarCoverageSchema.nullish(),
});
export type NowcastResponse = z.infer<typeof NowcastResponseSchema>;
