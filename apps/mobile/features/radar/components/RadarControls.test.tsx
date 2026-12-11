import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { palette } from '../../../shared/theme/theme';
import { useSchemeStore } from '../../../shared/theme/scheme.store';

import fixture from '../radarProducts.fixture.json';
import type { RadarProductsResponse } from '../radarProducts.utils';
import { RadarControls, type RadarControlsActions } from './RadarControls';
import type { ViewMode } from '../types';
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

async function renderControls(
  product: string,
  a = actions(),
  warnings = { enabled: true, count: 0 },
  extra: { viewMode?: ViewMode; timestamp?: string | null } = {},
) {
  await render(
    <RadarControls
      variant="full"
      frame={{ index: 0, total: 3, timestamp: extra.timestamp ?? null, formattedTime: '', isGap: false, gapMinutes: null }}
      playing={false}
      viewMode={extra.viewMode ?? 'composite'}
      onToggleLegend={a.togglePlay}
      legendVisible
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

describe('RadarControls timeline', () => {
  it('shows the frame age instead of a frame counter', async () => {
    const ts = new Date(Date.now() - 4 * 60_000).toISOString();
    await renderControls('reflectivity', actions(), undefined, { timestamp: ts });
    expect(screen.getByTestId('radar-frame-age').props.children).toBe('4 min ago');
    expect(screen.queryByTestId('radar-frame-count')).toBeNull();
  });

  it('labels the opacity slider "Opacity"', async () => {
    await renderControls('reflectivity');
    expect(screen.getByText('Opacity')).toBeTruthy();
    expect(screen.queryByText('Intensity')).toBeNull();
  });
});

describe('RadarControls 2D products in 3D', () => {
  it('tags 2D products (not reflectivity) and explains while in 3D / volume', async () => {
    await renderControls('reflectivity', actions(), undefined, { viewMode: '3d' });
    expect(screen.getByTestId('radar-product-mesh-2d')).toBeTruthy();
    expect(screen.queryByTestId('radar-product-reflectivity-2d')).toBeNull();
    expect(screen.getByTestId('radar-products-note')).toBeTruthy();
  });

  it('shows no tags in composite', async () => {
    await renderControls('reflectivity');
    expect(screen.queryByTestId('radar-product-mesh-2d')).toBeNull();
    expect(screen.queryByTestId('radar-products-note')).toBeNull();
  });

  it('wraps the chips instead of scrolling horizontally', async () => {
    await renderControls('reflectivity');
    expect(screen.getByTestId('radar-products').props.style).toEqual(
      expect.objectContaining({ flexWrap: 'wrap' }),
    );
  });
});

describe('RadarControls accessibility', () => {
  it('labels and roles every control', async () => {
    await renderControls('reflectivity');
    const ids = [
      'radar-mode-composite',
      'radar-mode-3d',
      'radar-mode-volume',
      'radar-product-mesh',
      'radar-play-pause',
      'radar-legend-toggle',
      'radar-preset-all',
      'radar-warnings-toggle',
    ];
    for (const id of ids) {
      const el = screen.getByTestId(id);
      expect(el.props.accessibilityLabel).toBeTruthy();
      expect(el.props.accessibilityRole).toBeTruthy();
    }
    for (const id of ['radar-timeline', 'radar-intensity', 'radar-dbz-min', 'radar-dbz-max']) {
      expect(screen.getByTestId(id).props.accessibilityLabel).toBeTruthy();
    }
    expect(screen.getByTestId('radar-legend-toggle').props.accessibilityLabel).toBe('Legend');
  });
});

describe('RadarControls theme', () => {
  const bg = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style)?.backgroundColor;

  it.each(['dark', 'light'] as const)('uses the %s accent for every selected control', async (scheme) => {
    useSchemeStore.setState({ scheme });
    await renderControls('echotop18', actions(), { enabled: true, count: 1 });
    const accent = palette[scheme].accent;
    for (const id of ['radar-mode-composite', 'radar-product-echotop18', 'radar-warnings-toggle', 'radar-legend-toggle', 'radar-play-pause']) {
      expect(bg(id)).toBe(accent);
    }
    expect(bg('radar-mode-3d')).not.toBe(accent);
    expect(bg('radar-product-mesh')).toBe(palette[scheme]['surface-2']);
  });
});
