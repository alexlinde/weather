/**
 * Text and metrics of the caption under a shared module image (where, when,
 * "Wx"), drawn by `ShareCard.tsx`.
 */

/** The instant an image shows. */
export interface CaptionWhen {
  ms: number;
  /** What happened then: "Observed", "Radar". */
  label?: string;
  /** Always the device's clock (the radar chrome's frame times are). */
  deviceTime?: boolean;
}

export interface Caption {
  place: string;
  when: string;
  credit?: string;
}

export const APP_MARK = 'Wx';

/** MapTiler's required attribution. */
export const MAP_CREDIT = '© MapTiler © OpenStreetMap contributors';

/** Image padding and caption lines (pt); text sizes are the type scale's label and caption. */
export const CARD = { padTop: 12, padBottom: 12, placeLine: 18, line: 16 } as const;

/** Height of the caption block, bottom padding included. */
export function captionHeight(c: Caption | Pick<Caption, 'credit'>): number {
  return CARD.placeLine + CARD.line * (c.credit ? 2 : 1) + CARD.padBottom;
}

/** The part of a picture left visible (pt from its top). */
export interface PictureWindow {
  top: number;
  height: number;
}

/**
 * What shows of a picture `height` tall when the strips and the caption cover
 * its edges, so that the image keeps its size (`CaptureHold.cover`). In a very
 * low view at least 40 % stays, and the image grows.
 */
export function coveredWindow(height: number, strips: { header?: number; footer?: number }, caption: Pick<Caption, 'credit'>): PictureWindow {
  const top = CARD.padTop + (strips.header ?? 0);
  const free = Math.ceil(height) - top - (strips.footer ?? 0) - captionHeight(caption);
  return { top, height: Math.max(free, Math.round(height * 0.4)) };
}

/** "UTC−5", "UTC+5:30", "UTC". */
export function utcOffsetLabel(offsetMin: number): string {
  if (offsetMin === 0) return 'UTC';
  const abs = Math.abs(offsetMin);
  const m = abs % 60;
  return `UTC${offsetMin < 0 ? '−' : '+'}${Math.floor(abs / 60)}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

const DATE_TIME: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

/**
 * "Thu, Dec 24, 2026, 8:41 AM PST": the location's local time, always with its
 * zone (the reader may be elsewhere). Without an offset, or with the device's
 * own, the device zone's short name; else the UTC offset.
 */
export function formatCaptionTime(ms: number, offsetMin: number | null): string {
  const date = new Date(ms);
  if (offsetMin === null || offsetMin === -date.getTimezoneOffset()) {
    return date.toLocaleString('en-US', { ...DATE_TIME, timeZoneName: 'short' });
  }
  const local = new Date(ms + offsetMin * 60_000).toLocaleString('en-US', { ...DATE_TIME, timeZone: 'UTC' });
  return `${local} ${utcOffsetLabel(offsetMin)}`;
}

export function buildCaption(place: string, when: CaptionWhen, offsetMin: number | null, credit?: string): Caption {
  const time = formatCaptionTime(when.ms, when.deviceTime ? null : offsetMin);
  return { place, when: when.label ? `${when.label} ${time}` : time, credit };
}

/** "Sun & moon" → "wx-sun-moon.png". */
export function shareFileName(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `wx-${slug}.png`;
}
