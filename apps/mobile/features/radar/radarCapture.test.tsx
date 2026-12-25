import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ShareModuleContext, type ShareModule } from '../../shared/share/shareContext';
import { RadarButtonColumn } from './components/RadarButtonColumn';
import type { RadarController } from './RadarController';
import { RadarCamera } from './RadarCamera';
import { holdRadarFrame, layerHeader, layerTitle, pictureMapPlace, pinOverlay } from './radarCapture';

const KC = { lng: -94.58, lat: 39.1 };

function viewAt(center: { lng: number; lat: number }, zoom: number, pitch = 0, bearing = 0) {
  const camera = new RadarCamera();
  camera.setViewport(390, 844, 3);
  camera.jumpTo({ center, zoom, pitch, bearing });
  return { camera, lngLatToScreen: (lng: number, lat: number) => camera.project(lng, lat) } as unknown as RadarController;
}

describe('pictureMapPlace', () => {
  it('names the location while it is in the picture', () => {
    expect(pictureMapPlace(viewAt(KC, 7), 'Kansas City', KC)).toBe('Kansas City');
    expect(pictureMapPlace(viewAt({ lng: -94.3, lat: 39.6 }, 7), 'Kansas City', KC)).toBe('Kansas City');
  });

  it('gives the map center once it is outside, or when the place has no coordinates', () => {
    const away = viewAt({ lng: -90.2, lat: 38.63 }, 7);
    expect(pictureMapPlace(away, 'Kansas City', KC)).toBe('Map center 38.63°N, 90.20°W');
    expect(pictureMapPlace(viewAt(KC, 9.5), 'Home', null)).toBe('Map center 39.100°N, 94.580°W');
  });

  it('follows the tilted, turned view: further ahead is in, behind the viewer is out', () => {
    const north = { lng: KC.lng, lat: KC.lat + 4 };
    expect(pictureMapPlace(viewAt(KC, 7), 'North', north)).toMatch(/^Map center/);
    expect(pictureMapPlace(viewAt(KC, 7, 60), 'North', north)).toBe('North');
    expect(pictureMapPlace(viewAt(KC, 7, 60, 180), 'North', north)).toMatch(/^Map center/);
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
    const info = { value: '42.5 dBZ', coords: '39.10, -94.58', distance: null, warnings: [] };
    await render(pinOverlay(info, 374));
    expect(screen.getByText('42.5 dBZ')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('describes the frame in the same task as the draw, before the still is ready', async () => {
    let still: (release: () => void) => void = () => undefined;
    const order: string[] = [];
    const controller = {
      freeze: () => (order.push('draw'), new Promise<() => void>((r) => (still = r))),
      engine: { timestamps: [{ timestamp: '2026-12-09T00:04:00Z' }], getCurrentFrameIndex: () => 0 },
    } as unknown as RadarController;
    const held = holdRadarFrame(controller, () => (order.push('read'), { place: 'Home' }));
    expect(order).toEqual(['draw', 'read']);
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
