import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Share, Text, View } from 'react-native';

import type { CaptureRequest } from './useModuleCapture.native';

const mockCapture = jest.fn<(r: CaptureRequest) => Promise<string>>();
const mockReport = jest.fn();
jest.mock('./useModuleCapture.native', () => ({
  useModuleCapture: () => ({ capture: mockCapture, host: null }),
}));
jest.mock('./reportShareError', () => ({ reportShareError: (...a: unknown[]) => mockReport(...a) }));

import { SectionHeader } from '../ui/SectionHeader';
import { ShareableModule } from './ShareableModule';
import { useCaptureArea, useCaptureSource, type CaptureSource } from './shareContext';
import { ShareNotice } from './ShareNotice';
import { useShareStore } from './share.store';

const { ShareableModule: WebShareableModule } =
  jest.requireActual<{ ShareableModule: typeof ShareableModule }>('./ShareableModule.tsx');
const dismissed = { action: Share.dismissedAction, activityType: undefined };
let present: jest.SpiedFunction<typeof Share.share>;

function Map({ source }: { source: CaptureSource }) {
  useCaptureSource(source);
  return null;
}

const module = (title: string, source?: CaptureSource) => (
  <ShareableModule title={title} place="Home" offsetMin={null}>
    <SectionHeader title={title} right={<Text>in</Text>} />
    {source ? <Map source={source} /> : null}
  </ShareableModule>
);
const press = (label: string) => fireEvent.press(screen.getByLabelText(label));

beforeEach(() => {
  useShareStore.setState({ active: null });
  mockCapture.mockReset().mockImplementation(async (r) => {
    r.onCaptured();
    return 'file:///x.png';
  });
  present = jest.spyOn(Share, 'share').mockResolvedValue(dismissed);
  mockReport.mockReset();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('ShareableModule', () => {
  it('gives its header a named share button; a header outside has none', async () => {
    await render(<SectionHeader title="Alone" />);
    expect(screen.queryByTestId('share-button')).toBeNull();
    await render(module('Hourly forecast'));
    expect(screen.getByLabelText('Share Hourly forecast')).toBeTruthy();
  });

  it('shows no button on Android (its Share takes no files)', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await render(module('Hourly forecast'));
    expect(screen.queryByTestId('share-button')).toBeNull();
  });

  it('captures with file name and caption, presents, and unlocks', async () => {
    await render(module('Sun & moon'));
    await press('Share Sun & moon');
    const request = mockCapture.mock.calls[0]![0];
    expect(request.fileName).toBe('wx-sun-moon.png');
    expect(request.caption.place).toBe('Home');
    expect(present).toHaveBeenCalledWith({ url: 'file:///x.png' });
    expect(useShareStore.getState().active).toBeNull();
    expect(screen.queryByTestId('share-notice')).toBeNull();
  });

  it('runs one share at a time, across modules', async () => {
    let finish: () => void = () => undefined;
    present.mockImplementation(() => new Promise((r) => (finish = () => r(dismissed))));
    await render(
      <>
        {module('Radar')}
        {module('Hourly forecast')}
      </>,
    );
    await press('Share Radar');
    for (const b of screen.getAllByTestId('share-button')) expect(b.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    await press('Share Hourly forecast');
    expect(mockCapture).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(screen.getAllByTestId('share-button')[0]!.props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('uses the content’s instant and credit, and releases it after the capture', async () => {
    const release = jest.fn();
    await render(module('Radar', async () => ({ release, when: { ms: 0, label: 'Radar', deviceTime: true }, credit: '© Map' })));
    await press('Share Radar');
    expect(mockCapture.mock.calls[0]![0].caption).toMatchObject({ credit: '© Map', when: expect.stringMatching(/^Radar .*19(69|70)/) });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('pictures only the marked area, with the content’s place, header, footer and overlay', async () => {
    const header = { height: 40, render: () => null };
    const footer = { height: 150, render: () => null };
    function Screen() {
      useCaptureSource(async () => ({ release: () => undefined, place: 'Map center', header, footer, cover: true, overlay: 'pin' }));
      return <View ref={useCaptureArea()} testID="area" />;
    }
    await render(
      <ShareableModule title="Radar" place="Home" offsetMin={null} fill>
        <SectionHeader title="Radar" />
        <Screen />
      </ShareableModule>,
    );
    await press('Share Radar');
    const request = mockCapture.mock.calls[0]![0];
    expect(request).toMatchObject({ header, footer, cover: true, overlay: 'pin', caption: { place: 'Map center' } });
    expect(request.root.current).not.toBeNull();
    expect((request.root.current as unknown as { props: { testID: string } }).props.testID).toBe('area');
  });

  it('a module that fills the screen places the failure note itself', async () => {
    mockCapture.mockRejectedValue(new Error('no'));
    const screenWith = (notice: boolean) => (
      <ShareableModule title="Radar" place="Home" offsetMin={null} fill>
        <SectionHeader title="Radar" />
        {notice ? <ShareNotice /> : null}
      </ShareableModule>
    );
    await render(screenWith(false));
    await press('Share Radar');
    expect(screen.queryByTestId('share-notice')).toBeNull();
    await screen.rerender(screenWith(true));
    expect(screen.getByTestId('share-notice')).toBeTruthy();
  });

  it('a failed capture: releases, reports, says so for a moment', async () => {
    jest.useFakeTimers();
    const release = jest.fn();
    mockCapture.mockRejectedValue(new Error('no'));
    await render(module('Radar', async () => ({ release })));
    await press('Share Radar');
    expect(release).toHaveBeenCalledTimes(1);
    expect(mockReport).toHaveBeenCalledWith('Radar', expect.any(Error));
    expect(screen.getByTestId('share-notice')).toHaveTextContent('Couldn’t create the image');
    expect(useShareStore.getState().active).toBeNull();
    await act(async () => jest.advanceTimersByTime(4000));
    expect(screen.queryByTestId('share-notice')).toBeNull();
  });

  it('shows the controls once the live view is read, but holds the content until the image is made', async () => {
    const release = jest.fn();
    let finish: (url: string) => void = () => undefined;
    mockCapture.mockImplementation((r) => (r.onCaptured(), new Promise((resolve) => (finish = resolve))));
    present.mockImplementation(async () => (expect(release).toHaveBeenCalledTimes(1), dismissed));
    await render(module('Radar', async () => ({ release })));
    await press('Share Radar');
    expect(mockCapture).toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    await act(async () => finish('file:///x.png'));
    expect(present).toHaveBeenCalledTimes(1);
    expect(mockReport).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('a source that finishes after the timeout is released', async () => {
    jest.useFakeTimers();
    const release = jest.fn();
    let ready: () => void = () => undefined;
    await render(module('Radar', () => new Promise((r) => (ready = () => r({ release })))));
    await press('Share Radar');
    await act(async () => jest.advanceTimersByTime(15_000));
    expect(screen.getByTestId('share-notice')).toBeTruthy();
    expect(mockCapture).not.toHaveBeenCalled();
    await act(async () => ready());
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('web: a plain pass-through, no button', async () => {
    await render(
      <WebShareableModule title="Radar" place="Home" offsetMin={null} testID="wrapper">
        <SectionHeader title="Radar" />
      </WebShareableModule>,
    );
    expect(screen.getByText('Radar')).toBeTruthy();
    expect(screen.queryByTestId('share-button')).toBeNull();
    expect(screen.queryByTestId('wrapper')).toBeNull();
  });
});
