import { describe, it, expect } from '@jest/globals';
import { isReportingObservation, stationHref, STATION_FRESH_S } from './stations.utils';

describe('stations utils', () => {
  it('builds the picker route', () => {
    expect(stationHref('home')).toBe('/station?locationId=home');
    expect(stationHref('loc a')).toBe('/station?locationId=loc%20a');
  });

  it('treats an observation as reporting when recent and with a temperature', () => {
    const now = 2_000_000_000_000;
    const epoch = now / 1000 - 60;
    expect(isReportingObservation({ observationEpoch: epoch, temp: 40 }, now)).toBe(true);
    expect(isReportingObservation({ observationEpoch: epoch, temp: null }, now)).toBe(false);
    expect(isReportingObservation({ observationEpoch: now / 1000 - STATION_FRESH_S - 1, temp: 40 }, now)).toBe(false);
    expect(isReportingObservation({ observationEpoch: null, temp: 40 }, now)).toBe(false);
  });
});
