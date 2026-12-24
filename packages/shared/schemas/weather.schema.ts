import { z } from 'zod';

/**
 * Display units: "e" imperial (°F, mph, in, inHg), "m" metric (°C, km/h, mm / cm, hPa),
 * "h" British (mph and miles for speed and distance, metric for everything else).
 */
export const UnitsSchema = z.enum(['e', 'm', 'h']);
export type Units = z.infer<typeof UnitsSchema>;

// ---------------------------------------------------------------------------
// Current PWS Observation
// ---------------------------------------------------------------------------

export const CurrentObservationSchema = z.object({
  stationId: z.string(),
  neighborhood: z.string().nullable(),
  observationTime: z.string(),
  observationEpoch: z.number().int().nullable().optional(),
  lat: z.number(),
  lon: z.number(),
  // Temperature
  temp: z.number().nullable(),
  feelsLike: z.number().nullable(),
  dewPoint: z.number().nullable(),
  // Humidity & Pressure
  humidity: z.number().nullable(),
  pressure: z.number().nullable(),
  // Precipitation
  precipRate: z.number().nullable(),
  precipTotal: z.number().nullable(),
  // Wind
  windSpeed: z.number().nullable(),
  windDir: z.number().nullable(),
  windGust: z.number().nullable(),
  // Solar / UV
  uv: z.number().nullable(),
  solarRadiation: z.number().nullable(),
  // Units indicator
  units: UnitsSchema,
  // Set only when resolved from lat/lon (distance to the chosen station)
  distanceMi: z.number().nullable().optional(),
  // Set when the pinned station was stale/offline/without temp and this nearby one was substituted
  fallbackFrom: z.string().nullable().optional(),
});

export type CurrentObservation = z.infer<typeof CurrentObservationSchema>;

export const NearbyStationSchema = z.object({
  stationId: z.string(),
  neighborhood: z.string().nullable().optional(),
  distanceMi: z.number().nullable().optional(),
  observationEpoch: z.number().nullable().optional(),
  temp: z.number().nullable().optional(),
  // Fresh observation with a temperature
  reporting: z.boolean(),
  units: UnitsSchema,
});

export type NearbyStation = z.infer<typeof NearbyStationSchema>;

export const NearbyStationsResponseSchema = z.object({
  data: z.array(NearbyStationSchema),
});

export const CurrentObservationResponseSchema = z.object({
  data: CurrentObservationSchema,
});

// ---------------------------------------------------------------------------
// Location search
// ---------------------------------------------------------------------------

export const LocationResultSchema = z.object({
  name: z.string(),
  context: z.string().nullable(),
  /** The city itself (`name` is often a neighborhood or street). */
  city: z.string().nullable().optional(),
  lat: z.number(),
  lon: z.number(),
  timezone: z.string().nullable(),
  placeId: z.string().nullable(),
});

export type LocationResult = z.infer<typeof LocationResultSchema>;

export const LocationSearchResponseSchema = z.object({
  data: z.array(LocationResultSchema),
});

export type LocationSearchResponse = z.infer<typeof LocationSearchResponseSchema>;

// ---------------------------------------------------------------------------
// 5-Day Forecast
// ---------------------------------------------------------------------------

export const ForecastDaySchema = z.object({
  dayOfWeek: z.string(),
  validDate: z.string(),
  // Day period
  dayIcon: z.number().nullable(),
  dayPhrase: z.string().nullable(),
  dayPrecipChance: z.number().nullable(),
  dayTemp: z.number().nullable(),
  dayHumidity: z.number().nullable(),
  dayWindSpeed: z.number().nullable(),
  dayWindDir: z.string().nullable(),
  // Forecast amounts for the part: rain in / mm, snow depth in / cm, range as stated ("1-3"). Optional: older backends omit them.
  dayRain: z.number().nullable().optional(),
  daySnow: z.number().nullable().optional(),
  daySnowRange: z.string().nullable().optional(),
  // Night period
  nightIcon: z.number().nullable(),
  nightPhrase: z.string().nullable(),
  nightPrecipChance: z.number().nullable(),
  nightTemp: z.number().nullable(),
  nightHumidity: z.number().nullable(),
  nightWindSpeed: z.number().nullable(),
  nightWindDir: z.string().nullable(),
  nightRain: z.number().nullable().optional(),
  nightSnow: z.number().nullable().optional(),
  nightSnowRange: z.string().nullable().optional(),
  // Day-level
  tempHigh: z.number().nullable(),
  tempLow: z.number().nullable(),
  // Calendar-day totals: rain in / mm, snow depth in / cm.
  rain: z.number().nullable().optional(),
  snow: z.number().nullable().optional(),
  sunrise: z.string().nullable(),
  sunset: z.string().nullable(),
  moonPhase: z.string().nullable(),
  // Null when the moon does not rise / set that day; optional until every
  // backend serves the fields.
  moonrise: z.string().nullable().optional(),
  moonset: z.string().nullable().optional(),
});

export type ForecastDay = z.infer<typeof ForecastDaySchema>;

export const ForecastResponseSchema = z.object({
  data: z.array(ForecastDaySchema),
});

// ---------------------------------------------------------------------------
// 7-Day PWS History
// ---------------------------------------------------------------------------

export const HistoryDaySchema = z.object({
  date: z.string(),
  tempHigh: z.number().nullable(),
  tempLow: z.number().nullable(),
  tempAvg: z.number().nullable(),
  precipTotal: z.number().nullable(),
  humidityHigh: z.number().nullable(),
  humidityLow: z.number().nullable(),
  windSpeedAvg: z.number().nullable(),
  windSpeedHigh: z.number().nullable(),
  pressureMax: z.number().nullable(),
  pressureMin: z.number().nullable(),
});

export type HistoryDay = z.infer<typeof HistoryDaySchema>;

export const HistoryResponseSchema = z.object({
  data: z.array(HistoryDaySchema),
});

// ---------------------------------------------------------------------------
// Query param schemas (used on backend routes)
// ---------------------------------------------------------------------------

export const CurrentQuerySchema = z.object({
  stationId: z.string().min(1),
  units: UnitsSchema.default('e'),
});

export const ForecastQuerySchema = z.object({
  lat: z.coerce.number(),
  lon: z.coerce.number(),
  units: UnitsSchema.default('e'),
});

export const HistoryQuerySchema = z.object({
  stationId: z.string().min(1),
  units: UnitsSchema.default('e'),
});
