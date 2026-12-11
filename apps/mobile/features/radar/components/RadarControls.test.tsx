import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import fixture from '../radarProducts.fixture.json';
import type { RadarProductsResponse } from '../radarProducts.utils';
import { RadarControls, type RadarControlsActions } from './RadarControls';
import { RadarLegend } from './RadarLegend';

jest.mock('@react-native-community/slider', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View };
});

const products = (fixture as RadarProductsResponse).products;

function actions(): RadarControlsActions {
  return {
    togglePlay: jest.fn(),
    seek: jest.fn(),
    setMode: jest.fn(),
    setPreset: jest.fn(),
    setOpacity: jest.fn(),
    setVerticalExaggeration: jest.fn(),
    setDbzRange: jest.fn(),
    setProduct: jest.fn(),
    toggleWarnings: jest.fn(),
  };
}

async function renderControls(product: string, a = actions(), warnings = { enabled: true, count: 0 }) {
  await render(
    <RadarControls
      variant="full"
      frame={{ index: 0, total: 3, timestamp: null, formattedTime: '', isGap: false, gapMinutes: null }}
      playing={false}
      viewMode="composite"
      product={product}
      products={products}
      preset="custom"
      opacity={0.8}
      verticalExaggeration={1}
      warningsEnabled={warnings.enabled}
      warningCount={warnings.count}
      dbzMin={5}
      dbzMax={75}
      actions={a}
    />,
  );
  return a;
}

describe('RadarControls products', () => {
  it('renders one chip per registry product with short labels', async () => {
    await renderControls('reflectivity');
    for (const p of products) expect(screen.getByTestId(`radar-product-${p.id}`)).toBeTruthy();
    expect(screen.getByText('Hail')).toBeTruthy();
    expect(screen.getByText('Rain 1h')).toBeTruthy();
  });

  it('selects a product', async () => {
    const a = await renderControls('reflectivity');
    await fireEvent.press(screen.getByTestId('radar-product-mesh'));
    expect(a.setProduct).toHaveBeenCalledWith('mesh');
  });

  it('shows dBZ presets and range only for reflectivity', async () => {
    await renderControls('reflectivity');
    expect(screen.getByTestId('radar-presets')).toBeTruthy();
    expect(screen.getByTestId('radar-dbz-range')).toBeTruthy();
    await screen.unmount();
    await renderControls('vil');
    expect(screen.queryByTestId('radar-presets')).toBeNull();
    expect(screen.queryByTestId('radar-dbz-range')).toBeNull();
  });
});

describe('RadarControls warnings toggle', () => {
  it('shows the active count while enabled and toggles', async () => {
    const a = await renderControls('reflectivity', actions(), { enabled: true, count: 3 });
    const chip = screen.getByTestId('radar-warnings-toggle');
    expect(chip.props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByText('Warnings (3)')).toBeTruthy();
    await fireEvent.press(chip);
    expect(a.toggleWarnings).toHaveBeenCalledTimes(1);
  });

  it('shows a plain label when disabled', async () => {
    await renderControls('reflectivity', actions(), { enabled: false, count: 3 });
    expect(screen.getByText('Warnings')).toBeTruthy();
    expect(screen.getByTestId('radar-warnings-toggle').props.accessibilityState).toEqual({ checked: false });
  });
});

describe('RadarLegend', () => {
  it('shows the NWS dBZ bands for reflectivity', async () => {
    await render(<RadarLegend product={products[0]} testID="legend" />);
    expect(screen.getByText('5–10 dBZ')).toBeTruthy();
    expect(screen.queryByTestId('legend-title')).toBeNull();
  });

  it('shows the product legend ticks and units', async () => {
    const mesh = products.find((p) => p.id === 'mesh')!;
    await render(<RadarLegend product={mesh} testID="legend" />);
    expect(screen.getByTestId('legend-title').props.children).toBe(`${mesh.label} (in)`);
    for (const t of mesh.legend) expect(screen.getByText(t.label)).toBeTruthy();
  });
});
