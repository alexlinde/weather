import { describe, it, expect, beforeEach } from '@jest/globals';

import { useRadarReadoutStore } from './radarReadout.store';

const s = () => useRadarReadoutStore.getState();

describe('radarReadout store', () => {
  beforeEach(() => useRadarReadoutStore.setState({ pin: null, hover: null }));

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
