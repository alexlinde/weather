/**
 * Where the sun and moon are: pure astronomy for the Sun & moon module (Meeus, Astronomical Algorithms, main terms;
 * rise and set times come out within about a minute). Times are UTC milliseconds; days are the 24 hours from a
 * location's local midnight, which the caller derives from the forecast's UTC offset (`dayStartMs`).
 */

const RAD = Math.PI / 180;
export const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** Sampling step along a day. */
const STEP_MS = 10 * MINUTE_MS;
const STEPS_PER_DAY = DAY_MS / STEP_MS;

/** TT − UT (Delta T), seconds: about 69–70 s in the 2020s. */
const DELTA_T_S = 70;
const UNIX_EPOCH_JD = 2440587.5;
const J2000_JD = 2451545;
const EARTH_RADIUS_KM = 6378;

/** Altitude (degrees) of the sun's or moon's centre at rise and set: refraction plus the disc's radius. */
export const HORIZON_ALT = -0.833;
/** Altitude (degrees) of the sun at first and last light (civil twilight). */
export const CIVIL_ALT = -6;

/** Mean distance to the moon: "average size". */
const MEAN_MOON_KM = 385_000;
/** A full moon closer than this is called a supermoon. */
const SUPERMOON_KM = 360_000;

export interface Place {
  lat: number;
  lon: number;
}

/** Unit vector to a body from a place: east, north, up. */
export type SkyVector = readonly [east: number, north: number, up: number];

// ── Positions ───────────────────────────────────────────────────────────────

/** Mean arguments of the sun and moon (radians). */
function meanArguments(ms: number) {
  const T = (ms / DAY_MS + UNIX_EPOCH_JD + DELTA_T_S / 86400 - J2000_JD) / 36525;
  const at = (deg: number, perCentury: number) => ((deg + perCentury * T) % 360) * RAD;
  return {
    L: at(218.3164477, 481267.88123421), // moon's mean longitude
    D: at(297.8501921, 445267.1114034), // elongation
    M: at(357.5291092, 35999.0502909), // sun's anomaly
    P: at(134.9633964, 477198.8675055), // moon's anomaly
    F: at(93.272095, 483202.0175233), // moon's argument of latitude
    S: at(280.46646, 36000.76983), // sun's mean longitude
  };
}

/** The sun's ecliptic longitude (radians). */
function sunLongitude(ms: number): number {
  const { S, M } = meanArguments(ms);
  return S + RAD * (1.914602 * Math.sin(M) + 0.019993 * Math.sin(2 * M) - 0.00569);
}

/** The moon's ecliptic longitude and latitude (radians) and distance (km). */
function moonEcliptic(ms: number): { lon: number; lat: number; km: number } {
  const { L, D, M, P, F } = meanArguments(ms);
  const { sin, cos } = Math;
  return {
    lon:
      L +
      RAD *
        (6.288774 * sin(P) +
          1.274027 * sin(2 * D - P) +
          0.658314 * sin(2 * D) +
          0.213618 * sin(2 * P) -
          0.185116 * sin(M) -
          0.114332 * sin(2 * F) +
          0.058793 * sin(2 * D - 2 * P) +
          0.057066 * sin(2 * D - M - P) +
          0.053322 * sin(2 * D + P) +
          0.045758 * sin(2 * D - M) -
          0.040923 * sin(M - P) -
          0.03472 * sin(D) -
          0.030383 * sin(M + P)),
    lat:
      RAD *
      (5.128122 * sin(F) +
        0.280602 * sin(P + F) +
        0.277693 * sin(P - F) +
        0.173237 * sin(2 * D - F) +
        0.055413 * sin(2 * D - P + F) +
        0.046271 * sin(2 * D - P - F)),
    km:
      385000.56 -
      20905.355 * cos(P) -
      3699.111 * cos(2 * D - P) -
      2955.968 * cos(2 * D) -
      569.925 * cos(2 * P) +
      48.888 * cos(M) +
      246.158 * cos(2 * D - 2 * P) -
      152.138 * cos(2 * D - M - P) -
      170.733 * cos(2 * D + P) -
      204.586 * cos(2 * D - M) -
      129.62 * cos(M - P) +
      108.743 * cos(D) +
      104.755 * cos(M + P) +
      79.661 * cos(P - 2 * F),
  };
}

/** Ecliptic direction (radians) as seen from a place; `km` applies the parallax of the nearby moon. */
function toLocal(ms: number, lon: number, lat: number, place: Place, km?: number): SkyVector {
  const { sin, cos } = Math;
  const tilt = 23.4365 * RAD;
  const x = cos(lat) * cos(lon);
  const y = cos(lat) * sin(lon) * cos(tilt) - sin(lat) * sin(tilt);
  const z = cos(lat) * sin(lon) * sin(tilt) + sin(lat) * cos(tilt);
  const days = ms / DAY_MS + UNIX_EPOCH_JD - J2000_JD;
  const sidereal = ((280.46061837 + 360.98564736629 * days + place.lon) % 360) * RAD;
  const phi = place.lat * RAD;
  const toMeridian = x * cos(sidereal) + y * sin(sidereal);
  const east = y * cos(sidereal) - x * sin(sidereal);
  const north = z * cos(phi) - toMeridian * sin(phi);
  const up = z * sin(phi) + toMeridian * cos(phi) - (km ? EARTH_RADIUS_KM / km : 0);
  const n = Math.hypot(east, north, up);
  return [east / n, north / n, up / n];
}

export function sunPosition(ms: number, place: Place): SkyVector {
  return toLocal(ms, sunLongitude(ms), 0, place);
}

export function moonPosition(ms: number, place: Place): SkyVector {
  const m = moonEcliptic(ms);
  return toLocal(ms, m.lon, m.lat, place, m.km);
}

/** Height above the horizon, degrees (negative below). */
export function altitudeDeg(v: SkyVector): number {
  return Math.asin(Math.max(-1, Math.min(1, v[2]))) / RAD;
}

/** Compass bearing, degrees clockwise from north. */
export function azimuthDeg(v: SkyVector): number {
  return (Math.atan2(v[0], v[1]) / RAD + 360) % 360;
}

/** How far the moon is ahead of the sun, 0–360°: 0 new, 90 first quarter, 180 full. */
export function moonPhaseDeg(ms: number): number {
  return ((((moonEcliptic(ms).lon - sunLongitude(ms)) / RAD) % 360) + 360) % 360;
}

export function moonDistanceKm(ms: number): number {
  return moonEcliptic(ms).km;
}

/** How much wider than average the moon looks at a distance, as a fraction (0.08 = 8 % wider). */
export function moonWidthExcess(km: number): number {
  return MEAN_MOON_KM / km - 1;
}

// ── One local day ───────────────────────────────────────────────────────────

/** The last local midnight at a UTC offset (minutes). */
export function dayStartMs(nowMs: number, offsetMin: number): number {
  const offset = offsetMin * MINUTE_MS;
  return Math.floor((nowMs + offset) / DAY_MS) * DAY_MS - offset;
}

export type SkyLevel = 'night' | 'twilight' | 'day';

/** A run of one level, from a time (minutes after local midnight) until the next band, the last one until the first. */
export interface SkyBand {
  from: number;
  level: SkyLevel;
}

const LEVELS: readonly SkyLevel[] = ['night', 'twilight', 'day'];

/** Day, twilight and night of a local day from the sun's altitude. One band when nothing changes (polar day / night). */
export function skyBands(dayStart: number, place: Place): SkyBand[] {
  const altitude = (ms: number) => altitudeDeg(sunPosition(ms, place));
  const levelAt = (ms: number) => {
    const a = altitude(ms);
    return a < CIVIL_ALT ? 0 : a < HORIZON_ALT ? 1 : 2;
  };
  let level = levelAt(dayStart);
  const bands: SkyBand[] = [{ from: 0, level: LEVELS[level] }];
  for (let t = dayStart; t < dayStart + DAY_MS; t += STEP_MS) {
    const next = levelAt(t + STEP_MS);
    if (next === level) continue;
    // Bisect to well under a second.
    const limit = Math.min(level, next) === 0 ? CIVIL_ALT : HORIZON_ALT;
    let a = t;
    let b = t + STEP_MS;
    const below = altitude(a) < limit;
    for (let i = 0; i < 20; i++) {
      const mid = (a + b) / 2;
      if (altitude(mid) < limit === below) a = mid;
      else b = mid;
    }
    bands.push({ from: (a + b) / 2 / MINUTE_MS - dayStart / MINUTE_MS, level: LEVELS[next] });
    level = next;
  }
  // A run over midnight is one band.
  if (bands.length > 1 && bands[0].level === bands[bands.length - 1].level) bands.shift();
  return bands;
}

/** Day and night from the forecast's sunrise and sunset (minutes after midnight), for a place without coordinates. */
export function forecastBands(sunrise: number | null, sunset: number | null): SkyBand[] {
  if (sunrise !== null && sunset !== null) {
    return [
      { from: sunrise, level: 'day' },
      { from: sunset, level: 'night' },
    ];
  }
  if (sunrise !== null) return [{ from: 0, level: 'night' }, { from: sunrise, level: 'day' }];
  if (sunset !== null) return [{ from: 0, level: 'day' }, { from: sunset, level: 'night' }];
  return [{ from: 0, level: 'day' }];
}

/** The level at a time of day (minutes after midnight). */
export function bandLevelAt(bands: readonly SkyBand[], minutes: number): SkyLevel {
  return (bands.findLast((b) => b.from <= minutes) ?? bands[bands.length - 1]).level;
}

/** When the moon is up on a day: from–to in minutes after midnight (over midnight when from > to), or all day. */
export type MoonUp = { from: number; to: number } | 'all-day' | null;

/**
 * Hours the moon is up, from its rise and set that day. A day without one of them runs from or to midnight; without
 * both, the moon is up all day or not at all.
 */
export function moonUpHours(rise: number | null, set: number | null, upNow: boolean): MoonUp {
  if (rise === null && set === null) return upNow ? 'all-day' : null;
  return { from: rise ?? 0, to: set ?? 1440 };
}

/** Steps over which the two ends of a day's track fade into each other. */
export const TRACK_FADE_STEPS = 18;

/** Positions through a day, reaching half a fade beyond both ends so that the ends overlap. */
function track(position: (ms: number, place: Place) => SkyVector, steps: number, dayStart: number, place: Place) {
  return Array.from({ length: steps + TRACK_FADE_STEPS + 1 }, (_, i) =>
    position(dayStart + (i - TRACK_FADE_STEPS / 2) * STEP_MS, place),
  );
}

export function sunTrack(dayStart: number, place: Place): SkyVector[] {
  return track(sunPosition, STEPS_PER_DAY, dayStart, place);
}

/** The moon comes round about 50 minutes later each day, so its track is that much longer. */
export function moonTrack(dayStart: number, place: Place): SkyVector[] {
  return track(moonPosition, STEPS_PER_DAY + 5, dayStart, place);
}

/**
 * UTC times when the sun's centre crosses `altitude` (degrees) on the calendar
 * date `ymd` ("2026-12-11") at a location: the sunrise equation with the
 * equation of time (about a minute). Null for an event that does
 * not happen that day (polar day or night).
 */
export function solarCrossings(
  ymd: string,
  lat: number,
  lon: number,
  altitude: number,
): { rise: number | null; set: number | null } {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return { rise: null, set: null };
  const noonUtcMs = Date.UTC(+m[1], +m[2] - 1, +m[3], 12);
  const n = Math.round(noonUtcMs / DAY_MS + UNIX_EPOCH_JD - J2000_JD + 0.0008);
  const jStar = n - lon / 360;
  const M = ((357.5291 + 0.98560028 * jStar) % 360) * RAD;
  const C = 1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M);
  const lambda = ((M / RAD + C + 180 + 102.9372) % 360) * RAD;
  const jTransit = J2000_JD + jStar + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * lambda);
  const sinDec = Math.sin(lambda) * Math.sin(23.4397 * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosW = (Math.sin(altitude * RAD) - Math.sin(lat * RAD) * sinDec) / (Math.cos(lat * RAD) * cosDec);
  if (cosW < -1 || cosW > 1) return { rise: null, set: null };
  const w = Math.acos(cosW) / RAD;
  const toMs = (j: number) => (j - UNIX_EPOCH_JD) * DAY_MS;
  return { rise: toMs(jTransit - w / 360), set: toMs(jTransit + w / 360) };
}

// ── Full moons ──────────────────────────────────────────────────────────────

/**
 * UTC time (ms) of the full moon of lunation `n` (the one after the new moon
 * `n` lunations after January 2000): Meeus, Astronomical Algorithms ch. 49,
 * main periodic terms; good to a few minutes.
 */
function fullMoonMs(n: number): number {
  const k = n + 0.5;
  const T = k / 1236.85;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const M = (2.5534 + 29.1053567 * k - 0.0000014 * T * T) * RAD; // sun's anomaly
  const P = (201.5643 + 385.81693528 * k + 0.0107582 * T * T) * RAD; // moon's anomaly
  const F = (160.7108 + 390.67050284 * k - 0.0016118 * T * T) * RAD; // latitude argument
  const node = (124.7746 - 1.56375588 * k + 0.0020672 * T * T) * RAD;
  const jde =
    2451550.09766 +
    29.530588861 * k +
    0.00015437 * T * T -
    0.40614 * Math.sin(P) +
    0.17302 * E * Math.sin(M) +
    0.01614 * Math.sin(2 * P) +
    0.01043 * Math.sin(2 * F) +
    0.00734 * E * Math.sin(P - M) -
    0.00515 * E * Math.sin(P + M) +
    0.00209 * E * E * Math.sin(2 * M) -
    0.00111 * Math.sin(P - 2 * F) -
    0.00057 * Math.sin(P + 2 * F) +
    0.00056 * E * Math.sin(2 * P + M) -
    0.00042 * Math.sin(3 * P) +
    0.00042 * E * Math.sin(M + 2 * F) +
    0.00038 * E * Math.sin(M - 2 * F) -
    0.00024 * E * Math.sin(2 * P - M) -
    0.00017 * Math.sin(node);
  return (jde - UNIX_EPOCH_JD) * DAY_MS - DELTA_T_S * 1000;
}

/** The first full moon at or after a time. */
export function fullMoonFrom(ms: number): number {
  // Start a lunation or two early, then step forward.
  let n = Math.floor((ms - Date.UTC(2000, 0, 6)) / (29.530588861 * DAY_MS)) - 2;
  let full = fullMoonMs(n);
  while (full < ms) full = fullMoonMs(++n);
  return full;
}

/** Distance (km) of a supermoon yesterday, today or tomorrow (local days); null without one. */
export function supermoonKm(dayStart: number): number | null {
  const full = fullMoonFrom(dayStart - DAY_MS);
  if (full >= dayStart + 2 * DAY_MS) return null;
  const km = moonDistanceKm(full);
  return km < SUPERMOON_KM ? km : null;
}
