import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { palette } from '../../../shared/theme/theme';
import { useSchemeStore } from '../../../shared/theme/scheme.store';
import fixture from '../radarProducts.fixture.json';
import type { RadarProductsResponse } from '../radarProducts.utils';
import type { FrameUpdate, ViewMode } from '../types';
import { RadarButtonColumn } from './RadarButtonColumn';
import { RadarLayersPanel, type RadarLayersPanelProps } from './RadarLayersPanel';
import { RadarLegendStrip } from './RadarLegendStrip';
import { RadarTimeline } from './RadarTimeline';
import { formatTimestamp } from '../RadarEngine';
import { RadarTopBar } from './RadarTopBar';

jest.mock('@react-native-community/slider', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View };
});

const products = (fixture as RadarProductsResponse).products;
const bg = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style)?.backgroundColor;

function frame(over: Partial<FrameUpdate> = {}): FrameUpdate {
  return { index: 1, total: 3, timestamp: null, formattedTime: '', isGap: false, gapMinutes: null, ...over };
}

async function renderTopBar(viewMode: ViewMode = 'composite', width = 374, onSelect = jest.fn()) {
  await render(
    <RadarTopBar
      locationName="Truckee"
      productLabel="Reflectivity"
      viewMode={viewMode}
      frame={frame({ timestamp: new Date(Date.now() - 3 * 60_000).toISOString() })}
      products={products}
      product="reflectivity"
      onSelectProduct={onSelect}
      onClose={jest.fn()}
      width={width}
    />,
  );
  return onSelect;
}

describe('RadarTopBar', () => {
  it('shows location, product · mode, time and age, and all seven chips in one row', async () => {
    await renderTopBar();
    expect(screen.getByTestId('radar-top-location').props.children).toBe('Truckee');
    expect(screen.getByTestId('radar-top-product').props.children).toBe('Reflectivity · 2D');
    expect(screen.getByTestId('radar-top-age').props.children).toBe('3 min ago');
    for (const p of products) expect(screen.getByTestId(`radar-product-${p.id}`)).toBeTruthy();
    const row = StyleSheet.flatten(screen.getByTestId('radar-products').props.style);
    expect(row.flexDirection).toBe('row');
    expect(row.flexWrap).toBeUndefined();
    expect(screen.getByText('Hail')).toBeTruthy();
    expect(screen.getByText('Rain')).toBeTruthy();
  });

  it('uses full chip labels when wide', async () => {
    await renderTopBar('composite', 560);
    expect(screen.getByText('Reflectivity')).toBeTruthy();
    expect(screen.getByText('Rain 1h')).toBeTruthy();
  });

  it('selects a product', async () => {
    const onSelect = await renderTopBar();
    await fireEvent.press(screen.getByTestId('radar-product-vil'));
    expect(onSelect).toHaveBeenCalledWith('vil');
  });

  it('tags 2D-only products in 3D', async () => {
    await renderTopBar('3d');
    expect(screen.getByTestId('radar-top-product').props.children).toBe('Reflectivity · 3D');
    expect(screen.getByTestId('radar-product-mesh-2d')).toBeTruthy();
    expect(screen.queryByTestId('radar-product-reflectivity-2d')).toBeNull();
  });

  it.each([304, 359, 377])('keeps the short label and the 2D tag of all seven chips on a %s pt bar', async (width) => {
    await renderTopBar('3d', width);
    expect(products).toHaveLength(7);
    expect(screen.getByText('Type')).toBeTruthy();
    // The tag is its own line under the label: beside it, seven chips would not fit.
    for (const p of products.slice(1)) {
      const lines = within(screen.getByTestId(`radar-product-${p.id}`)).getAllByText(/./);
      expect(lines.map((l) => l.props.children)).toEqual([expect.not.stringContaining('2D'), '2D']);
      const heights = lines.map((l) => StyleSheet.flatten(l.props.style).lineHeight as number);
      const chip = StyleSheet.flatten(screen.getByTestId(`radar-product-${p.id}`).props.style);
      expect(heights[0] + heights[1]).toBeLessThanOrEqual((chip.height as number) - 2);
    }
  });

  it.each(['dark', 'light'] as const)('selected chip uses the %s accent', async (scheme) => {
    useSchemeStore.setState({ scheme });
    await renderTopBar();
    expect(bg('radar-product-reflectivity')).toBe(palette[scheme].accent);
    expect(bg('radar-product-mesh')).toBe(palette[scheme]['surface-2']);
  });
});

describe('RadarButtonColumn', () => {
  function renderColumn(over: Partial<Parameters<typeof RadarButtonColumn>[0]> = {}) {
    const props = {
      viewMode: 'composite' as ViewMode,
      layersOpen: false,
      onRecenter: jest.fn(),
      onToggleLayers: jest.fn(),
      onToggle3d: jest.fn(),
      sectionOpen: false,
      onToggleSection: jest.fn(),
      bearing: 0,
      showReset: false,
      onResetOrientation: jest.fn(),
      ...over,
    };
    return render(<RadarButtonColumn {...props} />).then(() => props);
  }

  it('has 44 pt labelled buttons and hides reset at the default orientation', async () => {
    const p = await renderColumn();
    for (const id of ['radar-recenter', 'radar-layers-button', 'radar-3d-toggle']) {
      const el = screen.getByTestId(id);
      expect(el.props.accessibilityLabel).toBeTruthy();
      const st = StyleSheet.flatten(el.props.style);
      expect(st.width).toBe(44);
      expect(st.height).toBe(44);
    }
    expect(screen.queryByTestId('radar-reset-orientation')).toBeNull();
    await fireEvent.press(screen.getByTestId('radar-3d-toggle'));
    expect(p.onToggle3d).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('radar-recenter'));
    expect(p.onRecenter).toHaveBeenCalled();
  });

  it('shows reset when rotated and marks open panels with the accent', async () => {
    useSchemeStore.setState({ scheme: 'dark' });
    const p = await renderColumn({ showReset: true, bearing: 30, layersOpen: true, viewMode: 'volume' });
    await fireEvent.press(screen.getByTestId('radar-reset-orientation'));
    expect(p.onResetOrientation).toHaveBeenCalled();
    expect(bg('radar-layers-button')).toBe(palette.dark.accent);
    expect(bg('radar-3d-toggle')).toBe(palette.dark.accent);
    expect(screen.queryByTestId('radar-legend-toggle')).toBeNull();
  });
});

describe('RadarLayersPanel', () => {
  function renderPanel(over: Partial<RadarLayersPanelProps> = {}) {
    const props: RadarLayersPanelProps = {
      viewMode: 'composite',
      isReflectivity: true,
      preset: 'custom',
      opacity: 0.8,
      verticalExaggeration: 2,
      scaleIsAuto: false,
      sectionOpen: false,
      dbzMin: 5,
      dbzMax: 75,
      warningsEnabled: true,
      warningCount: 3,
      actions: {
        setPreset: jest.fn(),
        setOpacity: jest.fn(),
        setVerticalExaggeration: jest.fn(),
        setDbzRange: jest.fn(),
        toggleWarnings: jest.fn(),
      },
      onSelectView: jest.fn(),
      onClose: jest.fn(),
      ...over,
    };
    return render(<RadarLayersPanel {...props} />).then(() => props);
  }

  it('shows warnings with the count and toggles', async () => {
    const p = await renderPanel();
    expect(screen.getByTestId('radar-warnings-count').props.children).toBe('3 active');
    expect(screen.getByTestId('radar-warnings-toggle').props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByTestId('radar-warnings-toggle'));
    expect(p.actions.toggleWarnings).toHaveBeenCalled();
  });

  it('shows presets and the custom dBZ range for reflectivity only', async () => {
    const p = await renderPanel();
    expect(screen.getByTestId('radar-dbz-range')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('radar-preset-severe'));
    expect(p.actions.setPreset).toHaveBeenCalledWith('severe');
    await screen.unmount();
    await renderPanel({ isReflectivity: false });
    expect(screen.queryByTestId('radar-preset')).toBeNull();
    expect(screen.queryByTestId('radar-dbz-range')).toBeNull();
    expect(screen.getByTestId('radar-presets-na')).toBeTruthy();
  });

  it('picks the view, always showing the current one; vertical scale only in 3D', async () => {
    const p = await renderPanel();
    expect(screen.queryByTestId('radar-exaggeration')).toBeNull();
    expect(screen.getByTestId('radar-view-composite').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByTestId('radar-view-volume'));
    expect(p.onSelectView).toHaveBeenCalledWith('volume');
    await screen.unmount();
    await renderPanel({ viewMode: 'volume' });
    expect(screen.getByTestId('radar-exaggeration-value')).toHaveTextContent('2.0x');
    expect(screen.getByTestId('radar-view-volume').props.accessibilityState).toEqual({ selected: true });
  });

  it("says when the scale is the slice's own, and that the slice ignores the filter", async () => {
    await renderPanel({ viewMode: '3d', verticalExaggeration: 5, scaleIsAuto: true, sectionOpen: true });
    expect(screen.getByTestId('radar-exaggeration-value')).toHaveTextContent(/5\.0x\s*auto/);
    expect(screen.getByTestId('radar-presets-slice-note')).toBeTruthy();
  });

  it('keeps the custom range at least one step wide, and shows the opacity', async () => {
    const p = await renderPanel({ dbzMin: 20, dbzMax: 30 });
    await fireEvent(screen.getByTestId('radar-dbz-min'), 'valueChange', 60);
    expect(p.actions.setDbzRange).toHaveBeenLastCalledWith(25, 30);
    await fireEvent(screen.getByTestId('radar-dbz-max'), 'valueChange', 0);
    expect(p.actions.setDbzRange).toHaveBeenLastCalledWith(20, 25);
    expect(screen.getByTestId('radar-opacity-value')).toHaveTextContent('80%');
  });

  it('closes', async () => {
    const p = await renderPanel();
    await fireEvent.press(screen.getByTestId('radar-layers-close'));
    expect(p.onClose).toHaveBeenCalled();
  });
});

describe('RadarTimeline', () => {
  const ts = Array.from({ length: 3 }, (_, i) => ({
    timestamp: new Date(Date.UTC(2026, 11, 11, 14, i * 2)).toISOString(),
    is_gap: i === 2,
  }));

  it('steps, plays and marks gap frames', async () => {
    const onStep = jest.fn();
    const onTogglePlay = jest.fn();
    await render(
      <RadarTimeline
        frame={frame({ timestamp: ts[1].timestamp })}
        timestamps={ts}
        playing={false}
        onTogglePlay={onTogglePlay}
        onSeek={jest.fn()}
        onStep={onStep}
      />,
    );
    await fireEvent.press(screen.getByTestId('radar-step-back'));
    await fireEvent.press(screen.getByTestId('radar-step-forward'));
    expect(onStep.mock.calls).toEqual([[-1], [1]]);
    await fireEvent.press(screen.getByTestId('radar-play-pause'));
    expect(onTogglePlay).toHaveBeenCalled();
    expect(screen.getByTestId('radar-timeline-gap-2')).toBeTruthy();
    expect(screen.getByTestId('radar-timeline-now')).toBeTruthy();
    expect(screen.getByTestId('radar-timeline-start')).toHaveTextContent(formatTimestamp(ts[0].timestamp));
    expect(screen.queryByTestId('radar-timestamp')).toBeNull(); // frame time lives in the top bar
    expect(screen.queryByTestId('radar-frame-age')).toBeNull();
    expect(screen.getByTestId('radar-timeline').props.accessibilityRole).toBe('adjustable');
  });

  it('reports scrubbing: true on grant, false on release or terminate (never stuck)', async () => {
    const onScrubbing = jest.fn();
    const onSeek = jest.fn();
    await render(
      <RadarTimeline
        frame={frame({ timestamp: ts[1].timestamp })}
        timestamps={ts}
        playing={false}
        onTogglePlay={jest.fn()}
        onSeek={onSeek}
        onStep={jest.fn()}
        onScrubbing={onScrubbing}
      />,
    );
    const bar = screen.getByTestId('radar-timeline');
    const ev = { nativeEvent: { locationX: 0 } };
    await fireEvent(bar, 'responderGrant', ev);
    expect(onScrubbing.mock.calls).toEqual([[true]]);
    await fireEvent(bar, 'responderRelease', ev);
    expect(onScrubbing.mock.calls).toEqual([[true], [false]]);
    await fireEvent(bar, 'responderGrant', ev);
    await fireEvent(bar, 'responderTerminate', ev);
    expect(onScrubbing.mock.calls).toEqual([[true], [false], [true], [false]]);
    await fireEvent(bar, 'responderTerminate', ev); // a stray second end does not re-fire
    expect(onScrubbing).toHaveBeenCalledTimes(4);
  });

  it('gives screen readers the frame time, with the gap annotation', async () => {
    await render(
      <RadarTimeline
        frame={frame({ index: 2, timestamp: ts[2].timestamp, isGap: true, gapMinutes: 4 })}
        timestamps={ts}
        playing={false}
        onTogglePlay={jest.fn()}
        onSeek={jest.fn()}
        onStep={jest.fn()}
      />,
    );
    expect(screen.getByTestId('radar-timeline').props.accessibilityValue.text).toMatch(/\(\+4m\)$/);
  });
});

describe('RadarLegendStrip', () => {
  it('shows the units of the active product', async () => {
    await render(<RadarLegendStrip product={products.find((p) => p.id === 'echotop18')} />);
    expect(screen.getByTestId('radar-legend-strip-units').props.children).toBe('kft');
  });

  it('shows labelled swatches for a categorical product, and reports ready', async () => {
    const onReady = jest.fn();
    const type = products.find((p) => p.id === 'preciptype')!;
    await render(<RadarLegendStrip product={type} onReady={onReady} />);
    for (const c of type.categories!) {
      const swatch = screen.getByText(c.label).parent!.children[0];
      expect(typeof swatch === 'string' ? null : StyleSheet.flatten(swatch.props.style).backgroundColor).toBe(
        `rgb(${c.r},${c.g},${c.b})`,
      );
    }
    expect(screen.queryByTestId('radar-legend-strip-units')).toBeNull();
    expect(onReady).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId('radar-legend-strip'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 286, height: 25 } } });
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
