import { describe, expect, it } from '@jest/globals';
import type { ErrorEvent } from '@sentry/react-native';
import { APIError, TimeoutError } from './fetchWithTimeout';
import { beforeBreadcrumb, beforeSend, isExpectedNetworkError, scrubCoords, SENTRY_DSN } from './sentry.utils';

function errorEvent(type: string, url?: string): ErrorEvent {
  return {
    type: undefined,
    exception: { values: [{ type, value: 'x' }] },
    ...(url ? { request: { url } } : {}),
  };
}

describe('sentry.utils', () => {
  it('is disabled in tests (no DSN)', () => {
    expect(SENTRY_DSN).toBe('');
  });

  it('treats timeouts, API errors and aborts as expected', () => {
    expect(isExpectedNetworkError(new TimeoutError())).toBe(true);
    expect(isExpectedNetworkError(new APIError('HTTP 502', 502))).toBe(true);
    const abort = new Error('Aborted');
    abort.name = 'AbortError';
    expect(isExpectedNetworkError(abort)).toBe(true);
    expect(isExpectedNetworkError(new TypeError('undefined is not a function'))).toBe(false);
  });

  it('drops expected network errors and keeps real ones', () => {
    expect(beforeSend(errorEvent('TimeoutError'), { originalException: new TimeoutError() })).toBeNull();
    expect(beforeSend(errorEvent('APIError'), {})).toBeNull();
    const real = errorEvent('TypeError');
    expect(beforeSend(real, { originalException: new TypeError('boom') })).toBe(real);
  });

  it('strips coordinates from URLs', async () => {
    expect(scrubCoords('https://wx.example.com/api/weather/current?lat=39.3279&lon=-120.1833&units=e')).toBe(
      'https://wx.example.com/api/weather/current?lat=x&lon=x&units=e',
    );
    expect(scrubCoords('/radar?z=7&lat=39.3&lon=-120.2')).toBe('/radar?z=7&lat=x&lon=x');
    expect(scrubCoords('/x.bin?lat1=39.3&lon1=-120.2&lat2=39.5&lon2=-119.8&v=1')).toBe('/x.bin?lat1=x&lon1=x&lat2=x&lon2=x&v=1');
    expect(scrubCoords('/suggest?west=-121.1&south=38.9&east=-119.2&north=39.9')).toBe('/suggest?west=x&south=x&east=x&north=x');
    const ev = await beforeSend(errorEvent('Error', 'https://h/api/radar/nowcast?lat=1.5&lon=2.5'), {});
    expect(ev?.request?.url).toBe('https://h/api/radar/nowcast?lat=x&lon=x');
  });

  it('scrubs breadcrumb data and messages', () => {
    const crumb = beforeBreadcrumb(
      { category: 'fetch', message: 'GET /api/alerts/point?lat=1&lon=2', data: { url: '/x?latitude=1&longitude=2', status_code: 200 } },
      undefined,
    );
    expect(crumb?.message).toBe('GET /api/alerts/point?lat=x&lon=x');
    expect(crumb?.data).toEqual({ url: '/x?latitude=x&longitude=x', status_code: 200 });
  });
});
