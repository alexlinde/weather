import { z } from 'zod';
import { UnitsSchema } from './weather.schema';

// ---------------------------------------------------------------------------
// NWS hourly forecast + station observed overlay (GET /api/weather/hourly)
// — mirrors backend/weather/schemas.py (HourlyForecastResponse)
// ---------------------------------------------------------------------------

export const HourlyPointSchema = z.object({
  /** Hour start at the location ("2026-12-12T13:00:00-08:00"; "Z" without a zone). */
  time: z.string(),
  temp: z.number().nullable(),
  dewPoint: z.number().nullable(),
  /** % */
  skyCover: z.number().nullable(),
  windSpeed: z.number().nullable(),
  windGust: z.number().nullable(),
  /** Degrees the wind blows from. */
  windDir: z.number().nullable(),
  /** Probability of precipitation, %. */
  pop: z.number().nullable(),
  /** The hour's even share of the NWS period amount: liquid equivalent in in / mm (includes snow water). */
  precip: z.number().nullable(),
  /** The hour's even share of the period snowfall depth, in / cm. */
  snow: z.number().nullable(),
  /** NWS weather text ("Chance light rain"); null when none. */
  weather: z.string().nullable(),
});
export type HourlyPoint = z.infer<typeof HourlyPointSchema>;

export const AmountPeriodSchema = z.object({
  start: z.string(),
  hours: z.number(),
  amount: z.number().nullable(),
});
export type AmountPeriod = z.infer<typeof AmountPeriodSchema>;

export const ObservedHourSchema = z.object({
  /** Clock-hour start (same convention as HourlyPoint.time). */
  time: z.string(),
  /** The hour's last observation. */
  obsTime: z.string(),
  /** Hourly average. */
  temp: z.number().nullable(),
  tempHigh: z.number().nullable(),
  tempLow: z.number().nullable(),
  dewPoint: z.number().nullable(),
  windSpeed: z.number().nullable(),
  /** Hourly max. */
  windGust: z.number().nullable(),
  windDir: z.number().nullable(),
  /** Precipitation in the hour, in / mm. */
  precip: z.number().nullable(),
});
export type ObservedHour = z.infer<typeof ObservedHourSchema>;

export const HourlyForecastSchema = z.object({
  source: z.literal('NWS'),
  office: z.string(),
  gridX: z.number().int(),
  gridY: z.number().int(),
  updateTime: z.string().nullable(),
  fetchedAt: z.string(),
  /** api.weather.gov failed; this is the last good copy. */
  stale: z.boolean(),
  timeZone: z.string().nullable(),
  units: UnitsSchema,
  hours: z.array(HourlyPointSchema),
  precipPeriods: z.array(AmountPeriodSchema),
  snowPeriods: z.array(AmountPeriodSchema),
  stationId: z.string().nullable(),
  /** Null without a station or when its history failed to load. */
  observed: z.array(ObservedHourSchema).nullable(),
  observedStale: z.boolean(),
});
export type HourlyForecast = z.infer<typeof HourlyForecastSchema>;

export const HourlyForecastResponseSchema = z.object({
  /** False outside NWS coverage (data is then null). */
  covered: z.boolean(),
  data: HourlyForecastSchema.nullable(),
});
export type HourlyForecastResponse = z.infer<typeof HourlyForecastResponseSchema>;
