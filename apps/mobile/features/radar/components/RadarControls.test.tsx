import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { palette } from '../../../shared/theme/theme';
import { useSchemeStore } from '../../../shared/theme/scheme.store';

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

async function renderInline(timestamp: string | null = null, a = actions(), onExpand?: () => void) {
  await render(
    <RadarControls
      variant="inline"
      frame={{ index: 0, total: 3, timestamp, formattedTime: '', isGap: false, gapMinutes: null }}
      playing={false}
      viewMode="composite"
      product="reflectivity"
      products={products}
      preset="all"
      opacity={0.8}
      verticalExaggeration={1}
      dbzMin={5}
      dbzMax={75}
      actions={a}
      onExpand={onExpand}
    />,
  );
  return a;
}

describe('RadarControls (dashboard inline bar)', () => {
  it('shows the frame age instead of a frame counter', async () => {
    const ts = new Date(Date.now() - 4 * 60_000).toISOString();
    await renderInline(ts);
    expect(screen.getByTestId('radar-frame-age').props.children).toBe('4 min ago');
    expect(screen.queryByTestId('radar-frame-count')).toBeNull();
  });

  it('plays and expands; no full-screen controls inline', async () => {
    const onExpand = jest.fn();
    const a = await renderInline(null, actions(), onExpand);
    await fireEvent.press(screen.getByTestId('radar-play-pause'));
    expect(a.togglePlay).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('radar-expand-button'));
    expect(onExpand).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('radar-products')).toBeNull();
    expect(screen.queryByTestId('radar-presets')).toBeNull();
  });

  it.each(['dark', 'light'] as const)('uses the %s accent for the play button', async (scheme) => {
    useSchemeStore.setState({ scheme });
    await renderInline();
    const bg = StyleSheet.flatten(screen.getByTestId('radar-play-pause').props.style)?.backgroundColor;
    expect(bg).toBe(palette[scheme].accent);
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
