import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { useRadarViewStore } from './radarView.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockJumpTo = jest.fn();
const mockResetView = jest.fn();
const mockControllerOpts: Record<string, unknown>[] = [];
const mockSetZoomOverride = jest.fn();
let mockEcho: { km: number; bearingDeg: number; maxDbz: number } | null | undefined;
let mockFrameTime: string | null = null;
const mockController = {
  jumpTo: mockJumpTo,
  camera: { getZoom: () => 7 },
  scene: { nearestEcho: () => mockEcho, newestFrameTime: () => mockFrameTime },
  onViewChange: () => () => undefined,
};
jest.mock('./useRadarController', () => ({
  useRadarController: (opts: Record<string, unknown>) => (mockControllerOpts.push(opts), {
    controller: mockController,
    frame: { index: 0, total: 3, timestamp: '2026-01-01T12:00:00Z', isGap: false, gapMinutes: 0 },
    timestamps: [],
    playing: false,
    viewMode: 'composite',
    product: 'reflectivity',
    products: [],
    activeProduct: null,
    preset: 'all',
    opacity: 0.8,
    verticalExaggeration: 1,
    warningsEnabled: false,
    warningCount: 0,
    dbzMin: 5,
    dbzMax: 75,
    actions: { resetView: mockResetView, seek: jest.fn(), togglePlay: jest.fn(), setZoomOverride: mockSetZoomOverride },
    status: { state: 'ok' },
  }),
}));
jest.mock('./RadarSurface', () => ({ RadarSurface: () => null }));

import { DASHBOARD_CONTROLS_MAX_W, dashboardRadarHeight, RadarMap } from './RadarMap';
import { useNowcastStore, EMPTY_LOCATION_NOWCAST, pointKey } from '../nowcast/nowcast.store';
import { useHourlyStore, EMPTY_LOCATION_HOURLY } from '../hourly/hourly.store';
import { useDashboardRadarStore } from './dashboardRadar.store';
import type { NowcastResponse } from '@weather-cloud/shared';

beforeEach(() => {
  useRadarViewStore.getState().reset();
  mockJumpTo.mockClear();
  mockResetView.mockClear();
  mockControllerOpts.length = 0;
  mockSetZoomOverride.mockClear();
  mockEcho = undefined;
  mockFrameTime = null;
  useNowcastStore.setState({ byLocation: {} });
  useHourlyStore.setState({ byLocation: {} });
  useDashboardRadarStore.setState({ mode: 'auto' });
});

/** Every quiet input known and dry for "home" at 39.33, -120.18. */
function quietWeather() {
  mockEcho = { km: 290, bearingDeg: 44, maxDbz: 35 }; // 180 mi NE
  mockFrameTime = new Date(Date.now() - 3 * 60_000).toISOString();
  const data = { steps: [{ minutes: 0, intensity: 'none', probability: 0 }] } as unknown as NowcastResponse;
  useNowcastStore.setState({
    byLocation: { home: { ...EMPTY_LOCATION_NOWCAST, data, point: pointKey(39.33, -120.18), fetchedAt: Date.now() } },
  });
  useHourlyStore.setState({ byLocation: { home: { ...EMPTY_LOCATION_HOURLY, covered: false } } });
}

describe('RadarMap compact when quiet', () => {
  it('starts compact at zoom 6 (local) with the quiet label and no timeline; the chevron expands in place', async () => {
    quietWeather();
    const onExpand = jest.fn();
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" height={338} compactHeight={170} onExpand={onExpand} />);
    expect(screen.getByTestId('radar-quiet-label')).toHaveTextContent('No echoes \u226520 dBZ within 150 mi \u00b7 Nearest 180 mi NE');
    expect(screen.queryByTestId('radar-inline-controls')).toBeNull();
    expect(screen.queryByTestId('radar-reset-button')).toBeNull();
    // The clip animates 338 → 170.
    await waitFor(() => expect(StyleSheet.flatten(screen.getByTestId('radar-map-clip').props.style).height).toBe(170));
    expect(mockSetZoomOverride).toHaveBeenLastCalledWith(6, { center: { lng: -120.18, lat: 39.33 } });
    // The expand button still opens the radar screen.
    await fireEvent.press(screen.getByTestId('radar-expand-button'));
    expect(onExpand).toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('radar-compact-expand'));
    expect(screen.queryByTestId('radar-quiet-bar')).toBeNull();
    expect(screen.getByTestId('radar-inline-controls')).toBeTruthy();
    expect(mockSetZoomOverride).toHaveBeenLastCalledWith(null, { keepCamera: false });
  });

  const renderQuietMap = () =>
    render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" height={338} compactHeight={170} />);

  it('stays full while the overview is not loaded', async () => {
    quietWeather();
    mockEcho = undefined;
    await renderQuietMap();
    expect(screen.queryByTestId('radar-quiet-bar')).toBeNull();
  });

  it('stays full with an echo within 150 mi', async () => {
    quietWeather();
    mockEcho = { km: 100, bearingDeg: 0, maxDbz: 40 };
    await renderQuietMap();
    expect(screen.queryByTestId('radar-quiet-bar')).toBeNull();
  });

  it('stays full with Always full', async () => {
    quietWeather();
    useDashboardRadarStore.setState({ mode: 'full' });
    await renderQuietMap();
    expect(screen.queryByTestId('radar-quiet-bar')).toBeNull();
  });

  it('Compact setting: compact even when wet', async () => {
    useDashboardRadarStore.setState({ mode: 'compact' });
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" height={338} compactHeight={170} />);
    expect(screen.getByTestId('radar-quiet-bar')).toBeTruthy();
  });

  it('is never compact without a compact height', async () => {
    quietWeather();
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" height={338} />);
    expect(screen.queryByTestId('radar-quiet-bar')).toBeNull();
  });
});

describe('RadarMap reset and return from the full screen', () => {
  it('reset button returns to the location defaults (center, zoom 7) and records them as the shared view', async () => {
    useRadarViewStore.getState().setCamera({ lng: -100, lat: 30 }, 11);
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" />);
    await fireEvent.press(screen.getByTestId('radar-reset-button'));
    expect(mockResetView).toHaveBeenCalledWith({ lng: -120.18, lat: 39.33 }, 7);
    expect(useRadarViewStore.getState()).toMatchObject({ center: { lng: -120.18, lat: 39.33 }, zoom: 7, locationKey: 'home' });
    expect(screen.getByTestId('radar-reset-button').props.accessibilityLabel).toBe('Reset map to your location');
  });

  it('asks the controller to stop playback when the dashboard map becomes active again', async () => {
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" />);
    expect(mockControllerOpts[0]).toMatchObject({ pauseOnResume: true });
  });
});

describe('RadarMap timeline', () => {
  it('renders the shared timeline bar with step buttons and the frame time in the status chip', async () => {
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" />);
    expect(screen.getByTestId('radar-timeline-bar')).toBeTruthy();
    expect(screen.getByTestId('radar-step-back')).toBeTruthy();
    expect(screen.getByTestId('radar-step-forward')).toBeTruthy();
    expect(screen.getByTestId('radar-play-pause')).toBeTruthy();
    expect(screen.getByTestId('radar-timestamp')).toBeTruthy();
    expect(screen.getByTestId('radar-frame-age')).toBeTruthy();
  });
});

describe('RadarMap location changes', () => {
  it('recenters and updates the shared camera when the location changes', async () => {
    useRadarViewStore.getState().setCamera({ lng: -120.18, lat: 39.33 }, 9);
    const { rerender } = await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" />);
    expect(mockJumpTo).not.toHaveBeenCalled();

    await rerender(<RadarMap lat={40.68} lon={-73.94} locationKey="brooklyn" />);
    expect(mockJumpTo).toHaveBeenCalledWith({ center: { lng: -73.94, lat: 40.68 } });
    // The shared camera follows, so returning from the Locations screen
    // (which re-applies the shared camera) does not jump back; zoom is kept.
    expect(useRadarViewStore.getState()).toMatchObject({ center: { lng: -73.94, lat: 40.68 }, zoom: 9 });
  });

  it('recenters once when coordinates arrive for the same location', async () => {
    const { rerender } = await render(<RadarMap lat={39.7} lon={-104.9} locationKey="new" />);
    await rerender(<RadarMap lat={47.6} lon={-122.3} locationKey="new" />);
    expect(mockJumpTo).toHaveBeenCalledTimes(1);
    await rerender(<RadarMap lat={47.6} lon={-122.3} locationKey="new" />);
    expect(mockJumpTo).toHaveBeenCalledTimes(1);
  });
});

describe('RadarMap mounting for another location', () => {
  it('starts at the location when the shared camera belongs to a different one', async () => {
    useRadarViewStore.getState().centerOnLocation('brooklyn', { lng: -73.94, lat: 40.68 }, 8);
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" />);
    expect(useRadarViewStore.getState()).toMatchObject({
      locationKey: 'home',
      center: { lng: -120.18, lat: 39.33 },
      zoom: 8,
    });
  });

  it('keeps the shared camera when it belongs to the same location', async () => {
    useRadarViewStore.getState().centerOnLocation('home', { lng: -119, lat: 39 }, 9);
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" />);
    expect(useRadarViewStore.getState()).toMatchObject({ center: { lng: -119, lat: 39 }, zoom: 9 });
  });
});

describe('dashboardRadarHeight', () => {
  it('phone layout: 40 % of the window, 300–440 (default)', () => {
    expect(dashboardRadarHeight(667)).toBe(300);
    expect(dashboardRadarHeight(844)).toBe(338);
    expect(dashboardRadarHeight(932)).toBe(373);
    expect(dashboardRadarHeight(1400)).toBe(440);
    expect(dashboardRadarHeight(844, 'phone')).toBe(338);
  });

  it('compact: 170 on a phone, 260 on desktop, whatever the window', () => {
    expect(dashboardRadarHeight(844, 'phone', true)).toBe(170);
    expect(dashboardRadarHeight(1400, 'phone', true)).toBe(170);
    expect(dashboardRadarHeight(1080, 'desktop', true)).toBe(260);
  });

  it('desktop layout: 55 % of the window, 420–640', () => {
    expect(dashboardRadarHeight(700, 'desktop')).toBe(420);
    expect(dashboardRadarHeight(900, 'desktop')).toBe(495);
    expect(dashboardRadarHeight(1080, 'desktop')).toBe(594);
    expect(dashboardRadarHeight(1440, 'desktop')).toBe(640);
  });
});

describe('RadarMap controls width', () => {
  it('caps the timeline bar at 560 px, anchored left', async () => {
    await render(<RadarMap lat={39.33} lon={-120.18} locationKey="home" />);
    const style = StyleSheet.flatten(screen.getByTestId('radar-inline-controls').props.style);
    expect(DASHBOARD_CONTROLS_MAX_W).toBe(560);
    expect(style).toMatchObject({ position: 'absolute', left: 6, right: 6, maxWidth: 560 });
  });
});
