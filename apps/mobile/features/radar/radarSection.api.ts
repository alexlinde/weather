/** Slice requests: one frame's reflectivity above a line, and the ground along it (`backend/volume.py`, `terrain.py`). */
import { SectionFactsSchema, type SectionFacts } from '@weather-cloud/shared';

import { frameKey, type FrameRef } from './radar.utils';
import { RequestLimiter } from './requestLimiter';
import { echoTopM, lineQuery, type SectionLine, type SectionTexels } from './radarSection.utils';

export interface SectionFrame extends FrameRef {
  /** The server stores all levels of this frame (frames built before the feature don't have them). */
  has_volume?: boolean;
}

/** The `X-Facts` header; null when missing or not understood (the slice then does without). */
export function parseFacts(header: string | null | undefined): SectionFacts | null {
  if (!header) return null;
  try {
    return SectionFactsSchema.safeParse(JSON.parse(header)).data ?? null;
  } catch {
    return null;
  }
}

export async function loadSection(
  apiBase: string,
  frame: FrameRef,
  query: string,
  signal?: AbortSignal,
): Promise<SectionTexels | null> {
  const url = `${apiBase}/api/radar/cross-section/${encodeURIComponent(frame.timestamp)}.bin?${query}&v=${frame.rev ?? 0}`;
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const width = Number(res.headers.get('X-Width'));
  const height = Number(res.headers.get('X-Height'));
  const lengthKm = Number(res.headers.get('X-Length-Km'));
  const heightsM = (res.headers.get('X-Heights-M') ?? '').split(',').map(Number);
  const data = new Uint8Array(await res.arrayBuffer());
  const valid =
    width > 0 && height > 0 && data.length === width * height && heightsM.length === height && heightsM.every((h) => h > 0);
  return valid ? { data, width, height, heightsM, lengthKm, facts: parseFacts(res.headers.get('X-Facts')) } : null;
}

export async function loadTerrain(apiBase: string, query: string, signal?: AbortSignal): Promise<number[] | null> {
  const res = await fetch(`${apiBase}/api/radar/terrain?${query}`, { signal });
  if (!res.ok) return null;
  const body = (await res.json()) as { heights_m?: unknown };
  return Array.isArray(body.heights_m) ? (body.heights_m as number[]) : null;
}

export async function loadFreezing(apiBase: string, query: string, signal?: AbortSignal): Promise<(number | null)[] | null> {
  const res = await fetch(`${apiBase}/api/radar/freezing-level?${query}`, { signal });
  if (!res.ok) return null;
  const body = (await res.json()) as { heights_m?: unknown };
  return Array.isArray(body.heights_m) ? (body.heights_m as (number | null)[]) : null;
}

export type SectionStatus = 'ready' | 'loading' | 'unavailable' | 'failed';

export interface SectionView {
  status: SectionStatus;
  /** Slice to draw; while the line moves, the latest one that arrived (a moment behind the finger). */
  texels: SectionTexels | null;
  terrain: number[] | null;
  /** Freezing level at the terrain's points (newest hourly analysis, whatever the frame); null while unknown. */
  freezing: (number | null)[] | null;
  /** Highest echo in the loop's loaded frames, so the height scale holds still while it plays. */
  echoTopM: number;
}

export interface SectionTarget {
  line: SectionLine;
  dragging: boolean;
  frames: readonly SectionFrame[];
  index: number;
}

/** Requests in flight for the rest of the loop. */
const LOOP_REQUESTS = 4;
/** Wait before failed requests are tried again; doubles up to the maximum while they keep failing. */
export const RETRY_MS = 5000;
const RETRY_MAX_MS = 60_000;

const EMPTY: SectionView = { status: 'loading', texels: null, terrain: null, freezing: null, echoTopM: 0 };

/**
 * Keeps the slices of one line. While the line is being dragged only the shown
 * frame loads, one request at a time, always for the newest line; at rest the
 * shown frame comes first, then the rest of the loop from the newest frame back.
 */
export class SectionLoader {
  private _target: SectionTarget | null = null;
  private _query = '';
  private _slices = new Map<string, SectionTexels>();
  private _loading = new Set<string>();
  private _failed = new Set<string>();
  private _retryTimer: ReturnType<typeof setTimeout> | null = null;
  private _retryMs = RETRY_MS;
  private _terrain: number[] | null = null;
  private _freezing: (number | null)[] | null = null;
  private _echoTop = 0;
  /** Drawn while the first slice of a changed line loads. */
  private _last: Omit<SectionView, 'status'> | null = null;
  private _abort = new AbortController();
  private _limiter = new RequestLimiter(LOOP_REQUESTS);
  private _dragBusy = false;
  private _disposed = false;

  constructor(
    private readonly _apiBase: string,
    private readonly _onChange: () => void,
  ) {}

  update(target: SectionTarget | null): void {
    if (this._disposed) return;
    // What is on screen now stays there until the changed line's first slice arrives.
    const shown = this.view();
    if (shown.texels) this._last = shown;
    this._target = target;
    if (!target) {
      this._reset('');
      this._last = null;
      return;
    }
    if (target.dragging) {
      void this._pumpDrag();
      return;
    }
    const query = lineQuery(target.line);
    if (query !== this._query) this._reset(query);
    this._loadRest(target);
  }

  view(): SectionView {
    const t = this._target;
    if (!t) return EMPTY;
    const frame = t.frames[t.index];
    // While dragging, `_last` holds what the drag loaded.
    const current = !t.dragging && lineQuery(t.line) === this._query;
    const base = current
      ? {
          texels: null,
          // The old line's ground only bridges the load: never keep it when this line's failed.
          terrain: this._terrain ?? (this._failed.has('terrain') ? null : (this._last?.terrain ?? null)),
          freezing: this._freezing ?? (this._failed.has('freezing') ? null : (this._last?.freezing ?? null)),
          echoTopM: this._echoTop || (this._last?.echoTopM ?? 0),
        }
      : (this._last ?? EMPTY);
    if (!frame) return { ...base, texels: null, status: 'loading' };
    if (!frame.has_volume) return { ...base, texels: null, status: 'unavailable' };
    if (!current) return { ...base, status: base.texels ? 'ready' : 'loading' };
    const key = frameKey(frame);
    const texels = this._slices.get(key) ?? null;
    if (texels) return { ...base, texels, status: 'ready' };
    // First slice of a new line: keep the old picture for that moment, not an empty one.
    if (this._slices.size === 0 && this._last?.texels && !this._failed.has(key)) return { ...this._last, status: 'ready' };
    return { ...base, status: this._failed.has(key) && !this._loading.has(key) ? 'failed' : 'loading' };
  }

  /** The slice of the frame at `timestamp` for the line at rest; null unless exactly that one is loaded. */
  exact(timestamp: string): SectionView | null {
    const t = this._target;
    const frame = t?.frames.find((f) => f.timestamp === timestamp);
    if (!t || t.dragging || !frame || lineQuery(t.line) !== this._query) return null;
    const texels = this._slices.get(frameKey(frame));
    return texels ? { status: 'ready', texels, terrain: this._terrain, freezing: this._freezing, echoTopM: this._echoTop } : null;
  }

  dispose(): void {
    this._disposed = true;
    this._abort.abort();
    this._clearRetry();
  }

  private _reset(query: string): void {
    this._abort.abort();
    this._abort = new AbortController();
    this._query = query;
    this._slices.clear();
    this._loading.clear();
    this._failed.clear();
    this._clearRetry();
    this._retryMs = RETRY_MS;
    this._terrain = null;
    this._freezing = null;
    this._echoTop = 0;
  }

  private _loadRest(target: SectionTarget): void {
    const { signal } = this._abort;
    const query = this._query;
    if (!this._terrain) this._start('terrain', signal, true, () => loadTerrain(this._apiBase, query, signal), (h) => {
      this._terrain = h;
    });
    if (!this._freezing) this._start('freezing', signal, false, () => loadFreezing(this._apiBase, query, signal), (h) => {
      this._freezing = h;
    });
    const newestFirst = target.frames.map((_, i) => target.frames.length - 1 - i);
    for (const i of [target.index, ...newestFirst]) {
      const frame = target.frames[i];
      if (!frame?.has_volume || this._slices.has(frameKey(frame))) continue;
      const key = frameKey(frame);
      this._start(key, signal, i === target.index, () => loadSection(this._apiBase, frame, query, signal), (tex) => {
        this._slices.set(key, tex);
        this._echoTop = Math.max(this._echoTop, echoTopM(tex));
      });
    }
    // Frames that left the loop.
    const keep = new Set(target.frames.map(frameKey));
    for (const key of this._slices.keys()) if (!keep.has(key)) this._slices.delete(key);
  }

  private _clearRetry(): void {
    if (this._retryTimer) clearTimeout(this._retryTimer);
    this._retryTimer = null;
  }

  private _scheduleRetry(): void {
    if (this._retryTimer) return;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      this._retryMs = Math.min(RETRY_MAX_MS, this._retryMs * 2);
      this._failed.clear();
      if (this._target && !this._target.dragging) this._loadRest(this._target);
    }, this._retryMs);
  }

  private _start<T>(
    key: string,
    signal: AbortSignal,
    front: boolean,
    task: () => Promise<T | null>,
    done: (value: T) => void,
  ): void {
    if (this._loading.has(key) || this._failed.has(key)) return;
    this._loading.add(key);
    void this._limiter.run(task, signal, front).then((value) => {
      if (signal.aborted || this._disposed) return;
      this._loading.delete(key);
      if (value === null) {
        this._failed.add(key);
        this._scheduleRetry();
      } else {
        this._retryMs = RETRY_MS;
        done(value);
      }
      this._onChange();
    });
  }

  /** One request at a time for the newest line; loops until the drag has nothing newer. */
  private async _pumpDrag(): Promise<void> {
    if (this._dragBusy) return;
    this._dragBusy = true;
    let loaded = '';
    try {
      while (!this._disposed && this._target?.dragging) {
        const { line, frames, index } = this._target;
        const frame = frames[index];
        const query = lineQuery(line);
        const want = `${query}|${frame ? frameKey(frame) : ''}`;
        if (want === loaded || !frame?.has_volume) return;
        loaded = want;
        const [tex, terrain, freezing] = await Promise.all([
          loadSection(this._apiBase, frame, query).catch(() => null),
          loadTerrain(this._apiBase, query).catch(() => null),
          loadFreezing(this._apiBase, query).catch(() => null),
        ]);
        if (tex && terrain && !this._disposed && this._target?.dragging) {
          this._last = { texels: tex, terrain, freezing, echoTopM: Math.max(this._last?.echoTopM ?? 0, echoTopM(tex)) };
          this._onChange();
        }
      }
    } finally {
      this._dragBusy = false;
    }
  }
}
