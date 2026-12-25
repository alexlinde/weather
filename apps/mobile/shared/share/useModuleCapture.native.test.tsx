import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';

const mockCaptureRef = jest.fn<(ref: unknown, options: unknown) => Promise<string>>();
const mockRelease = jest.fn();
jest.mock('react-native-view-shot', () => ({
  captureRef: (ref: unknown, options: unknown) => mockCaptureRef(ref, options),
  releaseCapture: (path: string) => mockRelease(path),
}));
const mockFs = {
  deleteAsync: jest.fn(async (..._a: unknown[]) => undefined),
  makeDirectoryAsync: jest.fn(async (..._a: unknown[]) => undefined),
  copyAsync: jest.fn(async (..._a: unknown[]) => undefined),
};
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  deleteAsync: (...a: unknown[]) => mockFs.deleteAsync(...a),
  makeDirectoryAsync: (...a: unknown[]) => mockFs.makeDirectoryAsync(...a),
  copyAsync: (...a: unknown[]) => mockFs.copyAsync(...a),
}));
jest.mock('./nextFrames', () => ({ nextFrames: async () => undefined }));

import { ShareModuleContext, type ViewHandle } from './shareContext';
import { ShareButton } from './ShareButton';
import { useModuleCapture, type ModuleCapture } from './useModuleCapture.native';

let api: ModuleCapture;
function Host() {
  api = useModuleCapture();
  return <View>{api.host}</View>;
}
const root = {
  current: { measure: (cb: (...n: number[]) => void) => cb(0, 0, 390, 200.4, 0, 0) } as unknown as ViewHandle,
};
const onCaptured = jest.fn();
const start = () =>
  api.capture({ root, caption: { place: 'Home', when: 'Thu', credit: '© Map' }, fileName: 'wx-radar.png', onCaptured });

beforeEach(() => {
  jest.clearAllMocks();
  mockCaptureRef.mockResolvedValueOnce('/tmp/module.png').mockResolvedValueOnce('/tmp/card.png');
});

describe('native module capture', () => {
  it('pictures the module, then an off-screen card with the caption, and keeps one named file', async () => {
    await render(<Host />);
    let result: Promise<string>;
    await act(async () => {
      result = start();
    });
    expect(onCaptured).toHaveBeenCalled();
    const hidden = { includeHiddenElements: true };
    expect(screen.getByText('© Map', hidden)).toBeTruthy();
    const card = StyleSheet.flatten(screen.getByTestId('share-card', hidden).props.style);
    expect(card.left).toBeLessThan(-5000);
    expect(Number.isInteger(card.height)).toBe(true);

    let payload: string | undefined;
    await fireEvent(screen.getByTestId('share-card-image', hidden), 'load');
    await act(async () => {
      payload = await result;
    });
    expect(payload).toBe('file:///cache/share/wx-radar.png');
    expect(mockFs.deleteAsync).toHaveBeenCalledWith('file:///cache/share/', { idempotent: true });
    expect(mockFs.copyAsync).toHaveBeenCalledWith({ from: 'file:///tmp/card.png', to: 'file:///cache/share/wx-radar.png' });
    expect(mockRelease.mock.calls.map(([p]) => p).sort()).toEqual(['/tmp/card.png', '/tmp/module.png']);
    expect(screen.queryByTestId('share-card', hidden)).toBeNull();
  });

  it('waits for the header and the footer as well as the picture, and makes room for them', async () => {
    await render(<Host />);
    let ready: () => void = () => undefined;
    const header = { height: 55, render: (onReady: () => void) => ((ready = onReady), <View testID="header" />) };
    let footerReady: () => void = () => undefined;
    const footer = { height: 150, render: (onReady: () => void) => ((footerReady = onReady), <View testID="footer" />) };
    let result: Promise<string>;
    await act(async () => {
      result = api.capture({ root, caption: { place: 'Home', when: 'Thu' }, header, footer, overlay: <View testID="pin" />, fileName: 'a.png', onCaptured });
    });
    const hidden = { includeHiddenElements: true };
    expect(screen.getByTestId('header', hidden)).toBeTruthy();
    expect(screen.getByTestId('pin', hidden)).toBeTruthy();
    expect(screen.getByTestId('footer', hidden)).toBeTruthy();
    // Padding, header, picture (200.4 up), footer, caption of two lines.
    expect(StyleSheet.flatten(screen.getByTestId('share-card', hidden).props.style).height).toBe(12 + 55 + 201 + 150 + 46);
    await fireEvent(screen.getByTestId('share-card-image', hidden), 'load');
    expect(mockCaptureRef).toHaveBeenCalledTimes(1);
    await act(async () => ready());
    expect(mockCaptureRef).toHaveBeenCalledTimes(1);
    await act(async () => footerReady());
    await act(async () => {
      await result;
    });
    expect(mockCaptureRef).toHaveBeenCalledTimes(2);
  });

  it('covers the picture edges instead of growing when asked to', async () => {
    await render(<Host />);
    const ready: (() => void)[] = [];
    const strip = (height: number) => ({ height, render: (onReady: () => void) => (ready.push(onReady), null) });
    let result: Promise<string>;
    await act(async () => {
      result = api.capture({
        root: { current: { measure: (cb: (...n: number[]) => void) => cb(0, 0, 390, 800, 0, 0) } as unknown as ViewHandle },
        caption: { place: 'Home', when: 'Thu', credit: '© Map' }, header: strip(55), footer: strip(200), cover: true, fileName: 'a.png', onCaptured,
      });
    });
    const style = (id: string) => StyleSheet.flatten(screen.getByTestId(id, { includeHiddenElements: true }).props.style);
    expect(style('share-card').height).toBe(800);
    expect(style('share-card-window')).toMatchObject({ height: 800 - 12 - 55 - 200 - 62, overflow: 'hidden' });
    expect(style('share-card-image')).toMatchObject({ height: 800, marginTop: -67 }); // the map keeps its scale and place
    await act(async () => ready.forEach((r) => r()));
    await fireEvent(screen.getByTestId('share-card-image', { includeHiddenElements: true }), 'load');
    await act(async () => void (await result));
  });

  it('removes the card and the temp file when the picture does not load', async () => {
    await render(<Host />);
    let result: Promise<unknown>;
    await act(async () => {
      result = start().catch((e: Error) => e.message);
    });
    await fireEvent(screen.getByTestId('share-card-image', { includeHiddenElements: true }), 'error');
    await act(async () => {
      expect(await result).toMatch(/did not load/);
    });
    expect(mockRelease).toHaveBeenCalledWith('/tmp/module.png');
    expect(screen.queryByTestId('share-card', { includeHiddenElements: true })).toBeNull();
  });

  it('hides controls without opacity, which TouchableOpacity would fade into the picture', async () => {
    const context = { title: 'Radar', capturing: true, share: () => undefined, setSource: () => undefined, failed: false, area: { current: null } };
    await render(
      <ShareModuleContext.Provider value={context}>
        <ShareButton />
      </ShareModuleContext.Provider>,
    );
    const style = StyleSheet.flatten(screen.getByTestId('share-button').props.style);
    expect(style.transform).toEqual([{ scale: 0 }]);
  });
});
