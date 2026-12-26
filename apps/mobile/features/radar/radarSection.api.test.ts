import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { loadSection, parseFacts, RETRY_MS, SectionLoader, type SectionFrame } from './radarSection.api';
import type { SectionLine } from './radarSection.utils';

const frame = (i: number, over: Partial<SectionFrame> = {}): SectionFrame => ({
  timestamp: `2026-12-25T00:0${i}:00Z`,
  rev: 1,
  has_volume: true,
  ...over,
});
const line = (lng: number): SectionLine => ({ a: { lng, lat: 39 }, b: { lng: lng + 1, lat: 39 } });

interface Call {
  url: string;
  reply: (ok?: boolean) => Promise<void>;
}
let calls: Call[];
const slices = () => calls.filter((c) => c.url.includes('cross-section'));
const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

function response(url: string, ok: boolean) {
  const headers: Record<string, string> = {
    'X-Width': '2',
    'X-Height': '2',
    'X-Heights-M': '1000,2000',
    'X-Length-Km': '86.4',
  };
  return {
    ok,
    headers: { get: (k: string) => headers[k] ?? null },
    arrayBuffer: async () => Uint8Array.from([0, 1, 100, 0]).buffer,
    json: async () => ({ length_km: 86.4, heights_m: [1500, 1600] }),
    url,
  };
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  jest.useFakeTimers();
  calls = [];
  globalThis.fetch = ((url: string, init?: { signal?: AbortSignal }) =>
    new Promise((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      calls.push({
        url,
        reply: async (ok = true) => {
          resolve(response(url, ok));
          await settle();
        },
      });
    })) as unknown as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = realFetch;
});

describe('loadSection', () => {
  it('reads the slice and its shape from the headers', async () => {
    const p = loadSection('http://api', frame(1), 'q=1');
    expect(calls[0].url).toBe('http://api/api/radar/cross-section/2026-12-25T00%3A01%3A00Z.bin?q=1&v=1');
    await calls[0].reply();
    expect(await p).toMatchObject({ width: 2, height: 2, heightsM: [1000, 2000], lengthKm: 86.4 });
  });
});

describe('parseFacts', () => {
  const facts = {
    v: 1,
    max_dbz: 52,
    max_height_m: 750,
    max_agl_m: 600,
    max_dist_km: 42.7,
    top18_m: 4000,
    top30_m: null,
    top50_m: null,
    echo_fraction: 0.44,
    beam_min_agl_m: 200,
    beam_median_agl_m: 500,
    beam_max_agl_m: 950,
    blind_fraction: 0,
    freezing_m: 2015,
    flags: { overhang: false, bright_band: null, aloft_only: false, terrain_return_suspect: false },
  };

  it('reads the header', () => {
    expect(parseFacts(JSON.stringify(facts))).toEqual(facts);
  });

  it.each([null, undefined, '', 'nonsense', '{"v":2}', 'null', JSON.stringify({ ...facts, max_dbz: 'high' })])(
    'is nothing for %p',
    (header) => expect(parseFacts(header)).toBeNull(),
  );
});

describe('SectionLoader', () => {
  const frames = [frame(0), frame(1), frame(2)];

  it('loads the shown frame first, then the loop from the newest back', async () => {
    const onChange = jest.fn();
    const l = new SectionLoader('', onChange);
    l.update({ line: line(-120), dragging: false, frames, index: 1 });
    expect(l.view().status).toBe('loading');
    expect(calls[0].url).toContain('/terrain');
    expect(slices().map((c) => /T00%3A0(\d)/.exec(c.url)![1])).toEqual(['1', '2']); // 4 at once
    await slices()[0].reply();
    expect(slices()[2].url).toContain('T00%3A00');
    expect(l.view()).toMatchObject({ status: 'ready', echoTopM: 2000 });
    await calls[0].reply();
    expect(l.view().terrain).toEqual([1500, 1600]);
    expect(onChange).toHaveBeenCalledTimes(2);
    l.dispose();
  });

  it('gives a picture the slice of exactly its frame and line, never a stand-in', async () => {
    const l = new SectionLoader('', () => undefined);
    const at = (i: number) => l.exact(frames[i].timestamp);
    l.update({ line: line(-120), dragging: false, frames, index: 1 });
    expect(at(1)).toBeNull();
    await slices()[0].reply();
    expect(at(1)).toMatchObject({ status: 'ready', echoTopM: 2000 });
    expect(at(2)).toBeNull(); // still loading
    expect(l.exact('2020-01-01T00:00:00Z')).toBeNull();
    l.update({ line: line(-119), dragging: false, frames, index: 1 });
    expect(l.view().texels).not.toBeNull(); // the panel keeps the old line's slice for a moment
    expect(at(1)).toBeNull();
    l.dispose();
  });

  it('says so for a frame without stored levels, and never asks for it', () => {
    const l = new SectionLoader('', () => undefined);
    l.update({ line: line(-120), dragging: false, frames: [frame(0, { has_volume: false }), frame(1)], index: 0 });
    expect(l.view().status).toBe('unavailable');
    expect(slices()).toHaveLength(1);
    l.dispose();
  });

  it('while dragging: one request at a time, always the newest line', async () => {
    const l = new SectionLoader('', () => undefined);
    const drag = (lng: number) => l.update({ line: line(lng), dragging: true, frames, index: 2 });
    drag(-120);
    drag(-120.1);
    drag(-120.2);
    expect(slices()).toHaveLength(1);
    await calls[0].reply();
    await calls[1].reply();
    await calls[2].reply();
    expect(l.view().status).toBe('ready');
    expect(slices()).toHaveLength(2);
    expect(slices()[1].url).toContain('lon1=-120.2000');
    l.dispose();
  });

  it('keeps the old picture until the first slice of a new line arrives', async () => {
    const l = new SectionLoader('', () => undefined);
    l.update({ line: line(-120), dragging: false, frames, index: 1 });
    await slices()[0].reply();
    await calls[0].reply();
    const old = l.view().texels;
    l.update({ line: line(-119), dragging: false, frames, index: 1 });
    expect(l.view()).toMatchObject({ status: 'ready' });
    expect(l.view().texels).toBe(old);
    // The other frames' requests of the old line are aborted, which frees their slots.
    await settle();
    const now = slices().filter((c) => c.url.includes('lon1=-119.0000'));
    await now[0].reply();
    expect(l.view().texels).not.toBe(old);
    // Ground of the old line is not kept when the new line's fails.
    await calls.filter((c) => c.url.includes('/terrain') && c.url.includes('lon1=-119.0000'))[0].reply(false);
    expect(l.view().terrain).toBeNull();
    l.dispose();
  });

  it('retries a failed frame after a wait, without a tap', async () => {
    const l = new SectionLoader('', () => undefined);
    l.update({ line: line(-120), dragging: false, frames: [frame(0)], index: 0 });
    await slices()[0].reply(false);
    expect(l.view().status).toBe('failed');
    l.update({ line: line(-120), dragging: false, frames: [frame(0)], index: 0 });
    expect(slices()).toHaveLength(1);
    jest.advanceTimersByTime(RETRY_MS);
    expect(slices()).toHaveLength(2);
    await slices()[1].reply();
    expect(l.view().status).toBe('ready');
    l.dispose();
  });

  it('adds the freezing level when it comes; without it the slice is complete', async () => {
    const l = new SectionLoader('', () => {});
    l.update({ line: line(-120), dragging: false, frames: [frame(0)], index: 0 });
    const freezing = calls.find((c) => c.url.includes('freezing-level'))!;
    await slices()[0].reply();
    expect(l.view()).toMatchObject({ status: 'ready', freezing: null });
    await freezing.reply(false);
    expect(l.view()).toMatchObject({ status: 'ready', freezing: null });
    jest.advanceTimersByTime(RETRY_MS);
    await calls.filter((c) => c.url.includes('freezing-level'))[1].reply();
    expect(l.view().freezing).toEqual([1500, 1600]);
    expect(l.exact(frame(0).timestamp)?.freezing).toEqual([1500, 1600]);
  });

  it('stops everything when the slice closes', () => {
    const l = new SectionLoader('', () => undefined);
    l.update({ line: line(-120), dragging: false, frames, index: 0 });
    l.update(null);
    expect(l.view()).toMatchObject({ status: 'loading', texels: null });
    l.dispose();
  });
});
