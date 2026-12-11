import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { render } from '@testing-library/react-native';

import { useRadarViewStore } from './radarView.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockJumpTo = jest.fn();
const mockController = { jumpTo: mockJumpTo, camera: { getZoom: () => 7 } };
jest.mock('./useRadarController', () => ({
  useRadarController: () => ({
    controller: mockController,
    frame: { index: 0, total: 0 },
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
    actions: {},
    status: { state: 'ok' },
  }),
}));
jest.mock('./RadarSurface', () => ({ RadarSurface: () => null }));
jest.mock('./components/RadarControls', () => ({ RadarControls: () => null }));

import { RadarMap } from './RadarMap';

beforeEach(() => {
  useRadarViewStore.getState().reset();
  mockJumpTo.mockClear();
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
