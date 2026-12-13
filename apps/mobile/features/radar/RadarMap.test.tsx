import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { useRadarViewStore } from './radarView.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockJumpTo = jest.fn();
const mockResetView = jest.fn();
const mockControllerOpts: Record<string, unknown>[] = [];
const mockController = { jumpTo: mockJumpTo, camera: { getZoom: () => 7 } };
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
    actions: { resetView: mockResetView, seek: jest.fn(), togglePlay: jest.fn() },
    status: { state: 'ok' },
  }),
}));
jest.mock('./RadarSurface', () => ({ RadarSurface: () => null }));

import { DASHBOARD_CONTROLS_MAX_W, dashboardRadarHeight, RadarMap } from './RadarMap';

beforeEach(() => {
  useRadarViewStore.getState().reset();
  mockJumpTo.mockClear();
  mockResetView.mockClear();
  mockControllerOpts.length = 0;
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
