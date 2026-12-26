import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { SectionFacts } from '@weather-cloud/shared';

import { RadarCamera } from '../RadarCamera';
import type { RadarController } from '../RadarController';
import { formatTimestamp } from '../RadarEngine';
import type { SectionView } from '../radarSection.api';
import { useRadarSectionStore } from '../radarSection.store';
import { useSliceSuggestStore } from '../radarSliceSuggest.store';
import { defaultLine } from '../radarSection.utils';
import { RadarSectionLine } from './RadarSectionLine';
import { RadarSectionPanel } from './RadarSectionPanel';

const HOME = { lng: -120.18, lat: 39.33 };
const store = useRadarSectionStore;

function view(over: Partial<SectionView> = {}): SectionView {
  return {
    status: 'ready',
    // Two levels: blind / 30 dBZ below, 40 dBZ / none above.
    texels: { data: Uint8Array.from([1, 120, 140, 0]), width: 2, height: 2, heightsM: [3000, 6000], lengthKm: 100 },
    terrain: [1800, 2000],
    freezing: null,
    echoTopM: 6000,
    ...over,
  };
}

function controller(pitch = 0): RadarController {
  const camera = new RadarCamera();
  camera.setViewport(400, 800, 1);
  camera.jumpTo({ center: HOME, zoom: 8, pitch, bearing: 0 });
  return {
    camera,
    onViewChange: () => () => undefined,
    lngLatToScreen: (lng: number, lat: number) => camera.project(lng, lat),
    lngLatToScreenUnclipped: (lng: number, lat: number) => camera.projectUnclipped(lng, lat),
  } as unknown as RadarController;
}

beforeEach(() => store.getState().open(defaultLine(HOME, 8, 400)));

describe('RadarSectionPanel', () => {
  const frame = { timestamp: new Date(Date.now() - 4 * 60_000).toISOString(), isGap: false, gapMinutes: 0 };
  async function renderPanel(v = view()) {
    await render(<RadarSectionPanel view={v} frame={frame} plotHeight={100} units="e" />);
    await fireEvent(screen.getByTestId('radar-section-plot'), 'layout', { nativeEvent: { layout: { width: 200 } } });
  }

  it('names the line, reads a touched point and closes', async () => {
    await renderPanel();
    expect(screen.getByTestId('radar-section-title')).toHaveTextContent('Vertical slice');
    expect(screen.getByTestId('radar-section-detail')).toHaveTextContent(/ mi, W to E$/);
    // Scale 5 to 30 kft over 100 px: y 41.3 is about 6000 m.
    const touch = (locationX: number, locationY: number) => ({ nativeEvent: { locationX, locationY } });
    await fireEvent(screen.getByTestId('radar-section-plot'), 'responderGrant', touch(0, 41.3));
    expect(screen.getByTestId('radar-section-title')).toHaveTextContent('40 dBZ · 19.7 kft (13.8 above ground)');
    expect(screen.getByTestId('radar-section-detail')).toHaveTextContent('0.0 mi from A');
    expect(screen.getByTestId('radar-section-cursor')).toBeTruthy();
    await fireEvent(screen.getByTestId('radar-section-plot'), 'responderMove', touch(0, 85));
    expect(screen.getByTestId('radar-section-title')).toHaveTextContent(/^No coverage/);
    await fireEvent(screen.getByTestId('radar-section-plot'), 'responderMove', touch(500, 500));
    expect(store.getState().probe!.t).toBe(1);
    expect(screen.getByTestId('radar-section-title')).toHaveTextContent('Ground · 6.6 kft');
    await fireEvent.press(screen.getByTestId('radar-section-close'));
    expect(store.getState().line).toBeNull();
  });

  it('names the freezing level in the chosen unit, where it is above the ground', async () => {
    const measured = async (over: Partial<SectionView>, units: 'e' | 'm') => {
      await render(<RadarSectionPanel view={view(over)} frame={frame} plotHeight={100} units={units} />);
      await fireEvent(screen.getByTestId('radar-section-plot'), 'layout', { nativeEvent: { layout: { width: 300, height: 100 } } });
    };
    await measured({ freezing: [2500, 2600] }, 'e');
    expect(screen.getByTestId('radar-section-freezing')).toHaveTextContent('32°F');
    await screen.unmount();
    await measured({ freezing: [2500, 2600] }, 'm');
    expect(screen.getByTestId('radar-section-freezing')).toHaveTextContent('0°C');
    await screen.unmount();
    await measured({ freezing: [500, 600] }, 'e');
    expect(screen.queryByTestId('radar-section-freezing')).toBeNull();
  });

  it('says what it shows when the map shows another product', async () => {
    await render(<RadarSectionPanel view={view()} frame={frame} plotHeight={100} units="e" ownLegend />);
    expect(screen.getByTestId('radar-section-title')).toHaveTextContent('Vertical slice · Reflectivity');
    expect(screen.getByTestId('radar-section-legend-units')).toHaveTextContent('dBZ');
  });

  it('shows the time of the frame, also while a point is read or the frame has no slice', async () => {
    const time = new RegExp(`^${formatTimestamp(frame.timestamp)} · 4 min ago$`);
    await renderPanel();
    expect(screen.getByTestId('radar-section-time')).toHaveTextContent(time);
    await act(async () => store.getState().setProbe({ t: 0.25, heightM: 6000 }));
    expect(screen.getByTestId('radar-section-time')).toHaveTextContent(time);
    await renderPanel(view({ status: 'unavailable', texels: null }));
    expect(screen.getByTestId('radar-section-time')).toHaveTextContent(time);
  });

  it.each([
    ['loading', 'Loading slice…'],
    ['unavailable', 'No slice for this frame. Try a newer one.'],
    ['failed', "Couldn't load the slice. Trying again…"],
  ] as const)('says when it is %s', async (status, text) => {
    await renderPanel(view({ status, texels: null }));
    expect(screen.getByTestId('radar-section-message')).toHaveTextContent(text);
  });
});

describe('RadarSectionPanel facts and suggestions', () => {
  const frame = { timestamp: new Date().toISOString(), isGap: false, gapMinutes: 0 };
  const facts: SectionFacts = {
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
    flags: { overhang: true, bright_band: null, aloft_only: false, terrain_return_suspect: false },
  };
  const withFacts = (over: Partial<SectionFacts> = {}) => view({ texels: { ...view().texels!, facts: { ...facts, ...over } } });
  afterEach(() => useSliceSuggestStore.getState().reset());

  it('sums up the drawn slice until a point is read', async () => {
    await render(<RadarSectionPanel view={withFacts()} frame={frame} plotHeight={100} units="m" />);
    expect(screen.getByTestId('radar-section-facts')).toHaveTextContent('Max 52 dBZ at 2.5 kft · top 13 kft');
    expect(screen.getByTestId('radar-section-note-beam')).toHaveTextContent('Radar starts 0.7–3.1 kft up');
    expect(screen.getByTestId('radar-section-note-overhang')).toHaveTextContent('· Overhang');
    await act(async () => store.getState().setProbe({ t: 0, heightM: 6000 }));
    expect(screen.queryByTestId('radar-section-facts')).toBeNull();
    expect(screen.getByTestId('radar-section-title')).toHaveTextContent(/^40 dBZ/);
    expect(screen.getByTestId('radar-section-notes')).toBeTruthy();
  });

  it('keeps the notes line without facts', async () => {
    await render(<RadarSectionPanel view={view()} frame={frame} plotHeight={100} units="e" />);
    expect(screen.getByTestId('radar-section-title')).toHaveTextContent('Vertical slice');
    expect(screen.getByTestId('radar-section-notes')).toBeEmptyElement();
  });

  it('offers the suggested lines and marks the one on the map', async () => {
    const line = store.getState().line!;
    const suggestion = (id: string, lat: number) => ({
      id,
      kind: 'core' as const,
      lat1: lat,
      lon1: line.a.lng,
      lat2: lat,
      lon2: line.b.lng,
      length_km: 100,
      max_dbz: 50,
      top18_m: null,
      score: 1,
    });
    const onPick = jest.fn();
    await render(<RadarSectionPanel view={view()} frame={frame} plotHeight={100} units="e" onPickSuggestion={onPick} />);
    expect(screen.queryByTestId('radar-section-suggestions')).toBeNull();
    await act(async () => useSliceSuggestStore.setState({ suggestions: [suggestion('here', line.a.lat), suggestion('north', 41)], place: 'pin' }));
    expect(screen.getByTestId('radar-section-suggest-here').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('radar-section-suggest-north').props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(screen.getByTestId('radar-section-suggest-north'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'north' }));
  });
});

describe('RadarSectionLine', () => {
  it('draws the ends, the move handle and the point being read', async () => {
    await render(<RadarSectionLine controller={controller()} frameIndex={0} />);
    for (const id of ['radar-section-end-A', 'radar-section-end-B', 'radar-section-move']) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
    expect(screen.queryByTestId('radar-section-probe')).toBeNull();
    await act(async () => store.getState().setProbe({ t: 0.25, heightM: 3000 }));
    expect(screen.getByTestId('radar-section-probe')).toHaveStyle({ left: 140 - 7, top: 400 - 7 });
    await act(async () => store.getState().close());
    expect(screen.queryByTestId('radar-section-line')).toBeNull();
  });

  it('survives a tilted camera', async () => {
    await render(<RadarSectionLine controller={controller(60)} frameIndex={0} />);
    expect(screen.getByTestId('radar-section-line')).toBeTruthy();
  });
});
