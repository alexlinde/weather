import { describe, it, expect, beforeEach } from '@jest/globals';

import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import {
  createRadarReadoutStore,
  defaultRadarReadoutStore,
  RadarReadoutProvider,
  useRadarReadoutStore,
} from './radarReadout.store';

const s = () => defaultRadarReadoutStore.getState();

describe('radarReadout store', () => {
  beforeEach(() => defaultRadarReadoutStore.setState({ pin: null, hover: null }));

  it('starts empty', () => {
    expect(s().pin).toBeNull();
    expect(s().hover).toBeNull();
  });

  it('sets, moves and clears the pin', () => {
    s().setPin({ lng: -100, lat: 40 });
    expect(s().pin).toEqual({ lng: -100, lat: 40 });
    s().setPin({ lng: -90, lat: 35 });
    expect(s().pin).toEqual({ lng: -90, lat: 35 });
    s().clearPin();
    expect(s().pin).toBeNull();
  });

  it('tracks hover independently of the pin', () => {
    s().setPin({ lng: -100, lat: 40 });
    s().setHover({ lng: -80, lat: 30 });
    expect(s().hover).toEqual({ lng: -80, lat: 30 });
    s().setHover(null);
    expect(s().hover).toBeNull();
    expect(s().pin).not.toBeNull();
  });
});

describe('per-view scoping', () => {
  it('keeps pins in separate stores independent', () => {
    const inline = createRadarReadoutStore();
    const full = createRadarReadoutStore();
    full.getState().setPin({ lng: -90, lat: 35 });
    full.getState().setHover({ lng: -91, lat: 36 });
    expect(inline.getState().pin).toBeNull();
    expect(inline.getState().hover).toBeNull();
    expect(full.getState().pin).toEqual({ lng: -90, lat: 35 });
  });

  it('a component shows only the pin of its own provider', async () => {
    const a = createRadarReadoutStore();
    const b = createRadarReadoutStore();
    b.getState().setPin({ lng: 1, lat: 2 });
    function Probe({ id }: { id: string }) {
      const pin = useRadarReadoutStore((s) => s.pin);
      return <Text testID={id}>{pin ? 'pin' : 'none'}</Text>;
    }
    await render(
      <>
        <RadarReadoutProvider store={a}>
          <Probe id="a" />
        </RadarReadoutProvider>
        <RadarReadoutProvider store={b}>
          <Probe id="b" />
        </RadarReadoutProvider>
      </>,
    );
    expect(screen.getByTestId('a').props.children).toBe('none');
    expect(screen.getByTestId('b').props.children).toBe('pin');
  });
});
