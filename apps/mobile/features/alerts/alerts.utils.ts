/**
 * NWS alerts: types, hazard colors, point-in-polygon and display helpers.
 * Pure functions only (no React, no three.js).
 */
import type { ApiComponents } from '@weather-cloud/shared';

export type WarningPolygon = ApiComponents['schemas']['WarningPolygon'];
export type WarningParameters = ApiComponents['schemas']['WarningParameters'];
export type ActiveWarningsResponse = ApiComponents['schemas']['ActiveWarningsResponse'];
export type PointAlert = ApiComponents['schemas']['PointAlert'];
export type PointAlertsResponse = ApiComponents['schemas']['PointAlertsResponse'];

/** [lon, lat] */
export type Ring = number[][];
/** Rings: first is the outer boundary, the rest are holes. */
export type Polygon = Ring[];

/**
 * NWS hazard map colors (weather.gov/help-map), by event. One deliberate
 * exception: Flash Flood Warning is the radar-polygon green (#00FF00, as in
 * GRLevelX / RadarScope) instead of the hazard map's dark red #8B0000, which is
 * nearly invisible on the dark basemap and reads as a tornado warning.
 */
export const ALERT_COLORS: Readonly<Record<string, string>> = {
  'Tornado Warning': '#FF0000',
  'Extreme Wind Warning': '#FF8C00',
  'Severe Thunderstorm Warning': '#FFA500',
  'Flash Flood Warning': '#00FF00',
  'Special Marine Warning': '#FFA500',
  'Snow Squall Warning': '#C71585',
  'Dust Storm Warning': '#FFE4C4',
  'Tornado Watch': '#FFFF00',
  'Severe Thunderstorm Watch': '#DB7093',
  'Flash Flood Watch': '#2E8B57',
  'Flood Warning': '#00FF00',
  'Flood Watch': '#2E8B57',
  'Flood Advisory': '#00FF7F',
  'Hurricane Warning': '#DC143C',
  'Hurricane Watch': '#FF00FF',
  'Tropical Storm Warning': '#B22222',
  'Tropical Storm Watch': '#F08080',
  'Storm Surge Warning': '#B524F7',
  'Blizzard Warning': '#FF4500',
  'Ice Storm Warning': '#8B008B',
  'Winter Storm Warning': '#FF69B4',
  'Winter Storm Watch': '#4682B4',
  'Winter Weather Advisory': '#7B68EE',
  'Lake Effect Snow Warning': '#008B8B',
  'High Wind Warning': '#DAA520',
  'High Wind Watch': '#B8860B',
  'Wind Advisory': '#D2B48C',
  'Extreme Cold Warning': '#0000FF',
  'Cold Weather Advisory': '#AFEEEE',
  'Freeze Warning': '#483D8B',
  'Freeze Watch': '#00FFFF',
  'Frost Advisory': '#6495ED',
  'Extreme Heat Warning': '#C71585',
  'Heat Advisory': '#FF7F50',
  'Red Flag Warning': '#FF1493',
  'Fire Weather Watch': '#FFDEAD',
  'Dense Fog Advisory': '#708090',
  'Special Weather Statement': '#FFE4B5',
  'Air Quality Alert': '#808080',
  'Coastal Flood Warning': '#228B22',
  'Gale Warning': '#DDA0DD',
  'Small Craft Advisory': '#D8BFD8',
};

const SEVERITY_COLORS: Readonly<Record<string, string>> = {
  Extreme: '#FF0000',
  Severe: '#FFA500',
  Moderate: '#FFD700',
  Minor: '#87CEEB',
};
const DEFAULT_ALERT_COLOR = '#C0C0C0';

/** Hex color for an alert: by event, else by severity, else gray. */
export function alertColor(event: string, severity?: string | null): string {
  return ALERT_COLORS[event] ?? (severity ? SEVERITY_COLORS[severity] : undefined) ?? DEFAULT_ALERT_COLOR;
}

/** Map draw / readout priority: higher is more important (drawn on top, listed first). */
const PRIORITY: Readonly<Record<string, number>> = {
  'Tornado Warning': 7,
  'Extreme Wind Warning': 6,
  'Severe Thunderstorm Warning': 5,
  'Flash Flood Warning': 4,
  'Snow Squall Warning': 3,
  'Dust Storm Warning': 2,
  'Special Marine Warning': 1,
};

export function warningPriority(event: string): number {
  return PRIORITY[event] ?? 0;
}

/** Most important first. Stable for equal priority. */
export function sortByPriority<T extends { event: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => warningPriority(b.event) - warningPriority(a.event));
}

// ── Point in polygon ─────────────────────────────────────────────────────────

/** Even-odd ray cast. The ring may be open or closed. */
export function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Inside the outer ring and outside every hole. */
export function pointInPolygon(lng: number, lat: number, polygon: Polygon): boolean {
  if (polygon.length === 0 || !pointInRing(lng, lat, polygon[0])) return false;
  for (let h = 1; h < polygon.length; h++) {
    if (pointInRing(lng, lat, polygon[h])) return false;
  }
  return true;
}

/** Inside any polygon of a MultiPolygon. */
export function pointInMultiPolygon(lng: number, lat: number, polygons: readonly Polygon[]): boolean {
  return polygons.some((p) => pointInPolygon(lng, lat, p));
}

/** Warnings whose polygons contain the point, most important first. */
export function warningsAtPoint(
  warnings: readonly WarningPolygon[],
  lng: number,
  lat: number,
): WarningPolygon[] {
  return sortByPriority(warnings.filter((w) => pointInMultiPolygon(lng, lat, w.polygons)));
}

// ── Display ──────────────────────────────────────────────────────────────────

/** When the hazard ends: `ends`, else the message's `expires`. */
export function alertEndTime(a: { ends?: string | null; expires?: string | null }): string | null {
  return a.ends ?? a.expires ?? null;
}

/** "4:05 PM" in device local time, or null for a missing / invalid time. */
export function formatAlertTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  let h = d.getHours();
  const m = d.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m.toString().padStart(2, '0')} ${ampm}`;
}

/** "until 4:05 PM" (prefixed with the weekday when not today), or null. */
export function formatUntil(
  a: { ends?: string | null; expires?: string | null },
  now: Date = new Date(),
): string | null {
  const iso = alertEndTime(a);
  const t = formatAlertTime(iso);
  if (!iso || !t) return null;
  const d = new Date(iso);
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `until ${t}`;
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  return `until ${day} ${t}`;
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/**
 * Key impact tags as short phrases, e.g. ["Tornado radar indicated",
 * "Hail 1.00 in", "Wind 60 mph", "Considerable damage threat"].
 */
export function warningDetails(p: WarningParameters | null | undefined): string[] {
  if (!p) return [];
  const out: string[] = [];
  if (p.tornadoDetection) out.push(`Tornado ${p.tornadoDetection.toLowerCase()}`);
  if (p.flashFloodDetection) out.push(`Flash flood ${p.flashFloodDetection.toLowerCase()}`);
  if (p.maxHailSize) {
    const n = Number(p.maxHailSize);
    out.push(Number.isFinite(n) && n > 0 ? `Hail ${n.toFixed(2)} in` : `Hail ${p.maxHailSize}`);
  }
  if (p.maxWindGust) out.push(`Wind ${p.maxWindGust.replace(/MPH/i, 'mph')}`);
  const threat = p.tornadoDamageThreat ?? p.thunderstormDamageThreat ?? p.flashFloodDamageThreat;
  if (threat) out.push(`${sentence(threat)} damage threat`);
  return out;
}

/** Bounding box of a MultiPolygon's outer rings, or null when it has no points. */
export function polygonsBounds(
  polygons: readonly Polygon[],
): { west: number; south: number; east: number; north: number } | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const poly of polygons) {
    const outer = poly[0];
    if (!outer) continue;
    for (const pt of outer) {
      const [lng, lat] = pt;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (lng < west) west = lng;
      if (lng > east) east = lng;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  return Number.isFinite(west) ? { west, south, east, north } : null;
}

const SEVERITY_RANK: Readonly<Record<string, number>> = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };

/** Severity first (Extreme > Severe > ...), then server order. */
export function sortBySeverity<T extends { severity: string }>(alerts: readonly T[]): T[] {
  return [...alerts].sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0));
}

/** What the alert detail shows: a point alert, or a radar warning (no text body). */
export type AlertDetail = Pick<
  PointAlert,
  'id' | 'event' | 'severity' | 'headline' | 'areaDesc' | 'senderName' | 'sent' | 'onset' | 'expires' | 'ends' | 'parameters'
> &
  Partial<Pick<PointAlert, 'description' | 'instruction' | 'urgency' | 'certainty'>> & {
    /** It has a warning polygon (can be fitted on the radar). */
    hasPolygon: boolean;
  };

/**
 * Find an alert by id: point alerts (any loaded location; full text) first,
 * then the radar warnings (polygon). Null when neither has it.
 */
export function findAlert(
  id: string,
  pointAlertLists: readonly (readonly PointAlert[])[],
  warnings: readonly WarningPolygon[],
): AlertDetail | null {
  const w = warnings.find((x) => x.id === id);
  for (const list of pointAlertLists) {
    const a = list.find((x) => x.id === id);
    if (a) return { ...a, hasPolygon: Boolean(w) };
  }
  if (w) {
    const { polygons: _polygons, ...rest } = w;
    return { ...rest, hasPolygon: true };
  }
  return null;
}

/** Route to an alert's detail screen. */
export function alertHref(id: string): `/alert?id=${string}` {
  return `/alert?id=${encodeURIComponent(id)}`;
}

/** "Thu 4:05 PM" (weekday only when not today), or null. */
export function formatAlertDateTime(iso: string | null | undefined, now: Date = new Date()): string | null {
  const t = formatAlertTime(iso);
  if (!iso || !t) return null;
  const d = new Date(iso);
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return t;
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${t}`;
}

/** A list item ("- ", "* ") or a marine forecast period (".TONIGHT..."). */
const ITEM_START = /^(?:[-*•]\s|\.[A-Z])/;
/** Columns aligned with spaces (river stage tables). */
const TABLE_ROW = /\S {3,}\S/;
/**
 * NWS wraps at roughly 60-70 columns. If a line plus the next word fits in this
 * many, the line ended early on purpose. Kept below the narrowest wrapping seen.
 */
const EARLY_END_COLUMNS = 57;

/** Is the single line break between these two trimmed lines real, not wrapping? */
function isRealBreak(line: string, next: string): boolean {
  if (ITEM_START.test(next) || (TABLE_ROW.test(line) && TABLE_ROW.test(next))) return true;
  const nextIsCapital = /^(?:\.{3})?[A-Z]/.test(next);
  // County lists: "Kent County in Rhode Island..." one per line, of any length.
  if (line.endsWith('...') && nextIsCapital) return true;
  const endedEarly = line.length + 1 + next.split(/\s/, 1)[0].length <= EARLY_END_COLUMNS;
  return endedEarly && (nextIsCapital || /[.:!?]$/.test(line));
}

/**
 * Undo the fixed-width wrapping of NWS alert text so it reflows on any screen.
 * Blank lines stay paragraph breaks; a single break becomes a space unless it
 * is a real one (see `isRealBreak`). Only whitespace ever changes.
 */
export function unwrapAlertText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n\s*\n/)
    .map((paragraph) => {
      const lines = paragraph.split('\n').map((l) => l.trim());
      return lines.reduce((out, line, i) => out + (isRealBreak(lines[i - 1], line) ? '\n' : ' ') + line);
    })
    .join('\n\n');
}
