import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { useSchemeStore } from '../../../shared/theme/scheme.store';
import { useRadarProductStore } from '../radarProduct.store';
import fixture from '../radarProducts.fixture.json';
import type { RadarProductsResponse } from '../radarProducts.utils';
import { RadarButtonColumn } from './RadarButtonColumn';
import { RadarHelpScreen } from './RadarHelpScreen';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, canGoBack: () => true, replace: jest.fn(), push: jest.fn() }),
}));

const products = (fixture as RadarProductsResponse).products;

describe('RadarHelpScreen', () => {
  it('explains the pressure trend arrow with its steady threshold', async () => {
    await render(<RadarHelpScreen />);
    expect(screen.getByTestId('radar-help-section-pressure')).toHaveTextContent(/weight of the air.*0\.5 hPa.*0\.015\s+inHg/);
    expect(screen.getByTestId('radar-help-section-humidity')).toHaveTextContent(/Dew point.*Relative humidity/);
  });

  it.each(['light', 'dark'] as const)('renders sections and legends in %s', async (scheme) => {
    useSchemeStore.setState({ scheme });
    useRadarProductStore.setState({ registry: products });
    await render(<RadarHelpScreen />);
    for (const id of ['basics', 'reflectivity', 'products', 'warnings', 'locations', 'pin', '3d', 'timeline', 'gestures', 'humidity', 'pressure', 'safety']) {
      expect(screen.getByTestId(`radar-help-section-${id}`)).toBeTruthy();
    }
    for (const id of ['mesh', 'vil', 'echotop18', 'rotation60', 'qpe1h']) {
      expect(screen.getByTestId(`radar-help-product-${id}`)).toBeTruthy();
      expect(screen.getByTestId(`radar-help-legend-${id}`)).toBeTruthy();
    }
    expect(screen.getByTestId('radar-help-dbz-purple')).toBeTruthy();
    expect(screen.getByTestId('radar-help-warning-table')).toBeTruthy();
  });

  it('Done closes', async () => {
    await render(<RadarHelpScreen />);
    await fireEvent.press(screen.getByTestId('radar-help-done'));
    expect(mockBack).toHaveBeenCalled();
  });
});

describe('RadarButtonColumn help button', () => {
  const base = {
    viewMode: 'composite' as const,
    layersOpen: false,
    onToggleLayers: jest.fn(),
    onToggle3d: jest.fn(),
    bearing: 0,
    showReset: false,
    onResetOrientation: jest.fn(),
  };
  it('opens help, 44 pt, after the 2D/3D toggle', async () => {
    const onHelp = jest.fn();
    await render(<RadarButtonColumn {...base} onHelp={onHelp} />);
    const b = screen.getByTestId('radar-help-button');
    expect(b.props.accessibilityLabel).toBe('Radar help');
    await fireEvent.press(b);
    expect(onHelp).toHaveBeenCalled();
    const ids = screen.getByTestId('radar-button-column').props.children.flat().filter(Boolean).map((c: { key: string }) => c.key);
    expect(ids.indexOf('radar-help-button')).toBe(ids.indexOf('radar-3d-toggle') + 1);
  });
  it('is absent without onHelp', async () => {
    await render(<RadarButtonColumn {...base} />);
    expect(screen.queryByTestId('radar-help-button')).toBeNull();
  });
});
