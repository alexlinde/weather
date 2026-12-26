/**
 * Suggested slice lines (`GET /api/radar/slices/suggest`) for the part of the
 * map in view. The last ones stay while new ones load; a failure says nothing
 * (the chips are an extra) and is not retried: the next view or frame asks again.
 */
import { create } from 'zustand';
import { SliceSuggestionSchema, SliceSuggestResponseSchema, type SliceSuggestion } from '@weather-cloud/shared';

import { APIError, fetchJson } from '../../shared/lib/fetchWithTimeout';
import type { LngLat } from './mercator';
import type { MapBox } from './radarSliceSuggest.utils';

export const MAX_SUGGESTIONS = 3;

export interface SuggestRequest {
  apiBase: string;
  /** Newest frame with all levels. */
  timestamp: string;
  box: MapBox;
  /** The pin or the selected location, when it is in the box. */
  at: LngLat | null;
  /** What the chips call that place. */
  place: string;
}

interface SliceSuggestState {
  suggestions: SliceSuggestion[];
  /** The place these suggestions were asked about, as their labels name it. */
  place: string;
  load: (request: SuggestRequest) => Promise<void>;
  reset: () => void;
}

export function suggestUrl({ apiBase, timestamp, box, at }: SuggestRequest): string {
  const params: Record<string, string> = {
    timestamp,
    west: box.west.toFixed(3),
    south: box.south.toFixed(3),
    east: box.east.toFixed(3),
    north: box.north.toFixed(3),
    ...(at && { lat: at.lat.toFixed(3), lon: at.lng.toFixed(3) }),
  };
  return `${apiBase}/api/radar/slices/suggest?${new URLSearchParams(params).toString()}`;
}

/** The suggestions of a response; one that isn't understood (a new kind) is left out. */
export function parseSuggestions(body: unknown): SliceSuggestion[] {
  return SliceSuggestResponseSchema.parse(body)
    .suggestions.flatMap((s) => SliceSuggestionSchema.safeParse(s).data ?? [])
    .slice(0, MAX_SUGGESTIONS);
}

/** Only the latest request's answer counts. */
let latest = 0;

export const useSliceSuggestStore = create<SliceSuggestState>((set) => ({
  suggestions: [],
  place: '',
  load: async (request) => {
    const seq = ++latest;
    try {
      const suggestions = parseSuggestions(await fetchJson<unknown>(suggestUrl(request)));
      if (seq === latest) set({ suggestions, place: request.place });
    } catch (e) {
      // 404: this frame has no volume, or the server has no suggestions at all.
      if (seq === latest && e instanceof APIError && e.statusCode === 404) set({ suggestions: [] });
    }
  },
  reset: () => {
    latest++;
    set({ suggestions: [], place: '' });
  },
}));
