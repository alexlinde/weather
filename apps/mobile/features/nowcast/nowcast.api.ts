import { z } from 'zod';
import { NowcastResponseSchema, type NowcastResponse } from '@weather-cloud/shared';
import { apiFetch } from '../../shared/lib/api-client';

/** The device's IANA time zone (for clock times in the summary), if known. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** GET /api/radar/nowcast — precipitation nowcast for the next hour at a point. */
export async function getNowcast(lat: number, lon: number): Promise<NowcastResponse> {
  const params: Record<string, string> = { lat: lat.toFixed(4), lon: lon.toFixed(4) };
  const tz = deviceTimeZone();
  if (tz) params.tz = tz;
  const raw = await apiFetch('/api/radar/nowcast', params);
  return NowcastResponseSchema.parse(raw);
}

const TimestampsSchema = z.object({
  timestamps: z.array(z.object({ timestamp: z.string() })),
});

/** Newest published radar frame (GET /api/radar/timestamps), or null if none yet. */
export async function getLatestFrameTimestamp(): Promise<string | null> {
  const raw = await apiFetch('/api/radar/timestamps');
  const { timestamps } = TimestampsSchema.parse(raw);
  return timestamps.length > 0 ? timestamps[timestamps.length - 1].timestamp : null;
}
