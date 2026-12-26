import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, render } from '@testing-library/react-native';

import { RadarCamera } from './RadarCamera';
import type { RadarController } from './RadarController';
import { useRadarSectionStore } from './radarSection.store';
import { defaultLine } from './radarSection.utils';
import { useSliceSuggestStore, type SuggestRequest } from './radarSliceSuggest.store';
import { SUGGEST_REST_MS, useSliceSuggestions, type SliceSuggestionsInput } from './useSliceSuggestions';

const HOME = { lng: -120.18, lat: 39.33 };
const load = jest.fn<(request: SuggestRequest) => Promise<void>>(async () => {});
const realLoad = useSliceSuggestStore.getState().load;

function makeController() {
  const camera = new RadarCamera();
  camera.setViewport(400, 800, 1);
  camera.jumpTo({ center: HOME, zoom: 8 });
  const listeners = new Set<() => void>();
  const controller = {
    camera,
    disposed: false,
    screenToLngLat: (x: number, y: number) => camera.unproject(x, y),
    onViewChange: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as RadarController;
  const move = async (opts: Parameters<RadarCamera['jumpTo']>[0]) => {
    camera.jumpTo(opts);
    await act(async () => listeners.forEach((l) => l()));
  };
  return { controller, move };
}

let keep: () => void;
function Probe(props: SliceSuggestionsInput) {
  keep = useSliceSuggestions(props);
  return null;
}

const rest = (ms = SUGGEST_REST_MS) => act(async () => void jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  load.mockClear();
  useSliceSuggestStore.setState({ load });
});
afterEach(() => {
  jest.useRealTimers();
  useSliceSuggestStore.setState({ load: realLoad });
  useRadarSectionStore.getState().close();
});

describe('useSliceSuggestions', () => {
  const input = (controller: RadarController, over: Partial<SliceSuggestionsInput> = {}): SliceSuggestionsInput => ({
    apiBase: '',
    controller,
    open: true,
    timestamp: 't1',
    pin: null,
    rect: () => ({ left: 20, top: 100, right: 380, bottom: 500 }),
    place: () => ({ at: HOME, label: 'Home' }),
    ...over,
  });

  it('asks once the slice is open, then only for a new view or frame', async () => {
    const { controller, move } = makeController();
    const view = await render(<Probe {...input(controller)} />);
    expect(load).not.toHaveBeenCalled();
    await rest();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ timestamp: 't1', at: HOME, place: 'Home' }));

    // A nudge is no new view.
    await move({ center: { ...HOME, lng: -120.2 } });
    await rest();
    expect(load).toHaveBeenCalledTimes(1);

    // A real move asks once it rests.
    await move({ center: { ...HOME, lng: -119.5 } });
    await rest(SUGGEST_REST_MS - 100);
    await move({ center: { ...HOME, lng: -119 } });
    await rest(SUGGEST_REST_MS - 100);
    expect(load).toHaveBeenCalledTimes(1);
    await rest(100);
    expect(load).toHaveBeenCalledTimes(2);
    // The place is out of view now.
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ at: null }));

    await view.rerender(<Probe {...input(controller, { timestamp: 't2' })} />);
    await rest();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('waits while a handle is dragged and ignores a move to a picked line', async () => {
    const { controller, move } = makeController();
    await render(<Probe {...input(controller)} />);
    await rest();
    await move({ center: { ...HOME, lng: -119 } });
    keep();
    await rest();
    expect(load).toHaveBeenCalledTimes(1);

    useRadarSectionStore.getState().open(defaultLine(HOME, 8, 400));
    useRadarSectionStore.getState().setDragging(true);
    await move({ zoom: 6 });
    await rest(SUGGEST_REST_MS * 3);
    expect(load).toHaveBeenCalledTimes(1);
    useRadarSectionStore.getState().setDragging(false);
    await rest();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks again when a pin is dropped', async () => {
    const { controller } = makeController();
    const view = await render(<Probe {...input(controller)} />);
    await rest();
    const pin = { lng: -120.3, lat: 39.4 };
    await view.rerender(<Probe {...input(controller, { pin, place: () => ({ at: pin, label: 'pin' }) })} />);
    await rest();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ at: pin, place: 'pin' }));
  });

  it('asks nothing while closed or before the loop is known', async () => {
    const { controller, move } = makeController();
    const view = await render(<Probe {...input(controller, { open: false })} />);
    await move({ zoom: 6 });
    await view.rerender(<Probe {...input(controller, { timestamp: null })} />);
    await rest(SUGGEST_REST_MS * 2);
    expect(load).not.toHaveBeenCalled();
  });
});
