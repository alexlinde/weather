import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ShareModuleContext, type ShareModule } from '../../shared/share/shareContext';
import { RadarButtonColumn } from './components/RadarButtonColumn';
import type { RadarController } from './RadarController';
import { RadarCamera } from './RadarCamera';
import { holdRadarFrame, layerHeader, layerTitle, pictureMapPlace, pictureWindow, pinOverlay, sectionFooter } from './radarCapture';
import type { SectionProbe } from './radarSection.store';

const KC = { lng: -94.58, lat: 39.1 };

function viewAt(center: { lng: number; lat: number }, zoom: number, pitch = 0, bearing = 0) {
  const camera = new RadarCamera();
  camera.setViewport(390, 844, 3);
  camera.jumpTo({ center, zoom, pitch, bearing });
  return { camera, lngLatToScreen: (lng: number, lat: number) => camera.project(lng, lat), screenToLngLat: (x: number, y: number) => camera.unproject(x, y) } as unknown as RadarController;
}

const WHOLE = { top: 0, height: 844 };
const placeIn = (c: RadarController, name: string, at: { lng: number; lat: number } | null, shown = WHOLE) => pictureMapPlace(c, name, at, shown, 390);

describe('pictureMapPlace', () => {
  it('names the location while it is in the picture', () => {
    expect(placeIn(viewAt(KC, 7), 'Kansas City', KC)).toBe('Kansas City');
    expect(placeIn(viewAt({ lng: -94.3, lat: 39.6 }, 7), 'Kansas City', KC)).toBe('Kansas City');
  });

  it('gives the map center once it is outside, or when the place has no coordinates', () => {
    const away = viewAt({ lng: -90.2, lat: 38.63 }, 7);
    expect(placeIn(away, 'Kansas City', KC)).toBe('Map center 38.63°N, 90.20°W');
    expect(placeIn(viewAt(KC, 9.5), 'Home', null)).toBe('Map center 39.100°N, 94.580°W');
  });

  it('goes by the part of the map the image shows', () => {
    const header = layerHeader('Reflectivity', null);
    const shown = pictureWindow(844, header, { height: 200, render: () => null });
    expect(shown).toEqual({ top: 12 + header!.height, height: 844 - 12 - header!.height - 200 - 62 });
    const south = { lng: KC.lng, lat: KC.lat - 1.5 }; // below the middle: under the slice
    expect(placeIn(viewAt(KC, 7), 'South', south)).toBe('South');
    expect(placeIn(viewAt(KC, 7), 'South', south, shown)).toMatch(/^Map center 39\.[3-9]\d°N, 94\.58°W$/);
  });

  it('follows the tilted, turned view: further ahead is in, behind the viewer is out', () => {
    const north = { lng: KC.lng, lat: KC.lat + 4 };
    expect(placeIn(viewAt(KC, 7), 'North', north)).toMatch(/^Map center/);
    expect(placeIn(viewAt(KC, 7, 60), 'North', north)).toBe('North');
    expect(placeIn(viewAt(KC, 7, 60, 180), 'North', north)).toMatch(/^Map center/);
  });
});

describe('radar image content', () => {
  it('names the layer, and the mode only when not flat', () => {
    expect(layerTitle('Echo tops', 'composite')).toBe('Echo tops');
    expect(layerTitle('Reflectivity', '3d')).toBe('Reflectivity · 3D');
    expect(layerTitle('Reflectivity', 'volume')).toBe('Reflectivity · Volume');
  });

  it('the header is ready once the legend has its labels', async () => {
    const onReady = jest.fn();
    await render(<>{layerHeader('Reflectivity', null)!.render(onReady)}</>);
    expect(screen.getByText('dBZ')).toBeTruthy();
    expect(onReady).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId('radar-share-legend').children[0] as never, 'layout', {
      nativeEvent: { layout: { width: 300, height: 25 } },
    });
    expect(screen.getByText('40')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('the pin card has no controls', async () => {
    const info = { value: '42.5 dBZ', coords: '39.10, -94.58', distance: null, blind: null, warnings: [] };
    await render(pinOverlay(info, 374));
    expect(screen.getByText('42.5 dBZ')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  describe('vertical slice below the map', () => {
    const footer = (probe: SectionProbe | null, ownLegend = false) =>
      sectionFooter({
        line: { a: { lng: -121, lat: 39.3 }, b: { lng: -119.84, lat: 39.3 } },
        view: {
          status: 'ready',
          texels: { data: Uint8Array.from([1, 120, 140, 0]), width: 2, height: 2, heightsM: [3000, 6000], lengthKm: 100 },
          terrain: [1800, 2000],
          freezing: null,
          echoTopM: 6000,
        },
        probe,
        plotHeight: 100,
        units: 'e',
        ownLegend,
      })!;
    const measure = (el: unknown) =>
      fireEvent(el as never, 'layout', { nativeEvent: { layout: { width: 300, height: 100 } } });

    it('is ready once drawn, without a close button', async () => {
      const onReady = jest.fn();
      await render(<>{footer(null).render(onReady)}</>);
      expect(screen.getByText('Vertical slice · Reflectivity')).toBeTruthy();
      expect(screen.getByText(/ mi, W to E$/)).toBeTruthy();
      expect(onReady).not.toHaveBeenCalled();
      await measure(screen.getByTestId('radar-share-section-plot'));
      expect(onReady).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button')).toBeNull();
    });

    it('keeps the point being read', async () => {
      await render(<>{footer({ t: 0, heightM: 6000 }).render(jest.fn())}</>);
      await measure(screen.getByTestId('radar-share-section-plot'));
      expect(screen.getByText(/^Vertical slice · 40 dBZ · 19\.7 kft/)).toBeTruthy();
      expect(screen.getByTestId('radar-section-cursor')).toBeTruthy();
    });

    it('brings the reflectivity colors when the map shows another product, and waits for them', async () => {
      const onReady = jest.fn();
      expect(footer(null, true).height).toBeGreaterThan(footer(null).height);
      await render(<>{footer(null, true).render(onReady)}</>);
      await measure(screen.getByTestId('radar-share-section-plot'));
      expect(onReady).not.toHaveBeenCalled();
      await measure(screen.getByTestId('radar-share-section-legend').children[0]);
      expect(onReady).toHaveBeenCalledTimes(1);
    });
  });

  it('describes the frame in the same task as the draw, before the still is ready', async () => {
    let still: (release: () => void) => void = () => undefined;
    const order: string[] = [];
    const controller = {
      freeze: () => (order.push('draw'), new Promise<() => void>((r) => (still = r))),
      engine: { timestamps: [{ timestamp: '2026-12-09T00:04:00Z' }], getCurrentFrameIndex: () => 0 },
    } as unknown as RadarController;
    const held = holdRadarFrame(controller, (time) => (order.push(`read ${time}`), { place: 'Home' }));
    expect(order).toEqual(['draw', 'read 2026-12-09T00:04:00Z']);
    const release = jest.fn();
    still(release);
    expect(await held).toMatchObject({
      place: 'Home',
      release,
      credit: expect.stringContaining('OpenStreetMap'),
      when: { ms: Date.parse('2026-12-09T00:04:00Z'), label: 'Radar', deviceTime: true },
    });
  });
});

describe('RadarButtonColumn share button', () => {
  const column = (canShare: boolean) => (
    <RadarButtonColumn
      viewMode="composite"
      layersOpen={false}
      onToggleLayers={jest.fn()}
      onToggle3d={jest.fn()} sectionOpen={false} onToggleSection={jest.fn()}
      onHelp={jest.fn()}
      canShare={canShare}
      bearing={0}
      showReset
      onResetOrientation={jest.fn()}
    />
  );
  const share = jest.fn();
  const context: ShareModule = {
    title: 'Radar', capturing: false, share, setSource: () => undefined, failed: false, area: { current: null },
  };

  it('is absent without the share context (web, Android)', async () => {
    await render(column(true));
    expect(screen.queryByTestId('share-button')).toBeNull();
  });

  it('is a 44 pt "Share radar" button, off until a frame shows', async () => {
    await render(<ShareModuleContext.Provider value={context}>{column(false)}</ShareModuleContext.Provider>);
    expect(screen.getByLabelText('Share radar').props.accessibilityState).toMatchObject({ disabled: true });
    await render(<ShareModuleContext.Provider value={context}>{column(true)}</ShareModuleContext.Provider>);
    const button = screen.getByLabelText('Share radar');
    expect(button).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(button);
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('sits below help and above the compass', async () => {
    await render(<ShareModuleContext.Provider value={context}>{column(true)}</ShareModuleContext.Provider>);
    expect(screen.getAllByRole('button').map((b) => b.props.testID).slice(-3)).toEqual([
      'radar-help-button', 'share-button', 'radar-reset-orientation',
    ]);
  });
});
