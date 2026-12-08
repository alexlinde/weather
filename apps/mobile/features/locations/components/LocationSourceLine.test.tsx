import { describe, it, expect, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { CurrentObservation } from '@weather-cloud/shared';
import { LocationSourceLine } from './LocationSourceLine';
import { makeHomeLocation } from '../locations.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const NOW = 1_700_000_000_000;
const current = {
  stationId: 'KCATRUCK306',
  neighborhood: 'Park Slope',
  distanceMi: 0.3,
  observationEpoch: NOW / 1000 - 180,
} as unknown as CurrentObservation;

describe('LocationSourceLine', () => {
  it('renders nearest-station line', async () => {
    const loc = { ...makeHomeLocation(), id: 'a', stationId: null, isHome: false };
    await render(<LocationSourceLine location={loc} current={current} now={NOW} testID="sl" />);
    expect(screen.getByTestId('sl').props.children).toBe(
      'Station: Park Slope · 0.3 mi · updated 3 min ago',
    );
  });
  it('renders pinned-station line', async () => {
    await render(<LocationSourceLine location={makeHomeLocation()} current={current} now={NOW} testID="sl" />);
    expect(screen.getByTestId('sl').props.children).toBe(
      'Your station · KCATRUCK306 · updated 3 min ago',
    );
  });
});
