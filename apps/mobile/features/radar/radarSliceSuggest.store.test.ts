import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { parseSuggestions, suggestUrl, useSliceSuggestStore, type SuggestRequest } from './radarSliceSuggest.store';

const store = useSliceSuggestStore;
const REQUEST: SuggestRequest = {
  apiBase: 'http://api',
  timestamp: '2026-12-25T00:00:00Z',
  box: { west: -121, south: 39, east: -119.5, north: 40 },
  at: { lng: -120.18334, lat: 39.32 },
  place: 'pin',
};
const item = (id: string, kind = 'core') => ({
  id,
  kind,
  lat1: 39,
  lon1: -121,
  lat2: 39,
  lon2: -120,
  length_km: 86,
  max_dbz: null,
  top18_m: null,
  score: 1,
});
const reply = (status: number, suggestions: unknown[] = []) =>
  new Response(JSON.stringify({ timestamp: REQUEST.timestamp, suggestions }), { status });

const realFetch = globalThis.fetch;
const fetchMock = jest.fn<() => Promise<Response>>();
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  store.getState().reset();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('suggestions', () => {
  it('asks about the box, with the place only when given', () => {
    expect(suggestUrl(REQUEST)).toBe(
      'http://api/api/radar/slices/suggest?timestamp=2026-12-25T00%3A00%3A00Z&west=-121.000&south=39.000&east=-119.500&north=40.000&lat=39.320&lon=-120.183',
    );
    expect(suggestUrl({ ...REQUEST, at: null })).not.toContain('lat=');
  });

  it('skips a kind it does not know and keeps three', () => {
    const body = { timestamp: 't', suggestions: [item('a'), item('b', 'spiral'), item('c'), item('d'), item('e')] };
    expect(parseSuggestions(body).map((s) => s.id)).toEqual(['a', 'c', 'd']);
  });

  it('keeps the last ones through a failure and drops them on 404', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, [item('a')]));
    await store.getState().load(REQUEST);
    expect(store.getState()).toMatchObject({ place: 'pin', suggestions: [{ id: 'a' }] });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await store.getState().load(REQUEST);
    fetchMock.mockResolvedValueOnce(reply(500));
    await store.getState().load(REQUEST);
    expect(store.getState().suggestions).toHaveLength(1);
    fetchMock.mockResolvedValueOnce(reply(404));
    await store.getState().load(REQUEST);
    expect(store.getState().suggestions).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('drops an answer that a later request or a reset overtook', async () => {
    let answer: (r: Response) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    const slow = store.getState().load(REQUEST);
    store.getState().reset();
    answer(reply(200, [item('old')]));
    await slow;
    expect(store.getState().suggestions).toEqual([]);
  });
});
