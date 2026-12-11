import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';

import type { WarningPolygon } from '../../alerts/alerts.utils';
import { useWarningsStore } from '../../alerts/warnings.store';
import type { RadarController } from '../RadarController';
import { useRadarReadoutStore } from '../radarReadout.store';
import { RadarReadout } from './RadarReadout';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const SQUARE = [
  [-97, 35],
  [-96, 35],
  [-96, 36],
  [-97, 36],
  [-97, 35],
];

const tor: WarningPolygon = {
  id: 'tor',
  event: 'Tornado Warning',
  severity: 'Extreme',
  areaDesc: 'X',
  expires: new Date(Date.now() + 1800_000).toISOString(),
  polygons: [[SQUARE]],
  parameters: { tornadoDetection: 'RADAR INDICATED', maxHailSize: '1.00' },
};

const controller = {
  sampleAt: () => null,
  onViewChange: () => () => {},
} as unknown as RadarController;

beforeEach(() => {
  useWarningsStore.setState({ enabled: true, warnings: [tor] });
  useRadarReadoutStore.setState({ pin: null, hover: null });
});

describe('RadarReadout warnings', () => {
  it('lists the warnings containing the pin', async () => {
    useRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout-warning-0-event').props.children).toMatch(
      /^Tornado Warning · until /,
    );
    expect(screen.getByTestId('radar-readout-warning-0-details').props.children).toBe(
      'Tornado radar indicated · Hail 1.00 in',
    );
  });

  it('shows no warning line outside polygons or when warnings are off', async () => {
    useRadarReadoutStore.getState().setPin({ lng: -90, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.queryByTestId('radar-readout-warning-0')).toBeNull();
    await screen.unmount();

    useWarningsStore.setState({ enabled: false });
    useRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout')).toBeTruthy();
    expect(screen.queryByTestId('radar-readout-warning-0')).toBeNull();
  });
});

describe('RadarReadout layout', () => {
  it('lifts the pin card above floating controls via bottomInset', async () => {
    useRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} bottomInset={120} />);
    expect(screen.getByTestId('radar-readout').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ bottom: 128 })]),
    );
  });

  it('defaults to an 8px bottom offset', async () => {
    useRadarReadoutStore.getState().setPin({ lng: -96.5, lat: 35.5 });
    await render(<RadarReadout controller={controller} frameIndex={0} />);
    expect(screen.getByTestId('radar-readout').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ bottom: 8 })]),
    );
  });
});
