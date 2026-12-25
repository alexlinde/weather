import { describe, expect, it } from '@jest/globals';

import { buildCaption, captionHeight, coveredWindow, formatCaptionTime, shareFileName, utcOffsetLabel } from './shareCaption.utils';

const MS = Date.UTC(2026, 11, 24, 13, 45);
/** An offset the test machine is not in. */
const other = -new Date(MS).getTimezoneOffset() === 330 ? 345 : 330;

describe('share caption', () => {
  it('labels UTC offsets', () => {
    expect([utcOffsetLabel(-480), utcOffsetLabel(330), utcOffsetLabel(0)]).toEqual(['UTC−8', 'UTC+5:30', 'UTC']);
  });

  it('formats the location’s local time with its offset', () => {
    const text = formatCaptionTime(MS, other);
    expect(text).toMatch(/^Thu, Dec 24, 2026/);
    expect(text).toContain(other === 330 ? '7:15' : '7:30');
    expect(text).toMatch(new RegExp(`${other === 330 ? 'UTC\\+5:30' : 'UTC\\+5:45'}$`));
  });

  it('uses the device zone without an offset, and for device-time instants (radar frames)', () => {
    const device = formatCaptionTime(MS, null);
    expect(device).not.toMatch(/UTC\+5:/);
    expect(buildCaption('Home', { ms: MS, label: 'Radar', deviceTime: true }, other, '© X')).toEqual({
      place: 'Home',
      when: `Radar ${device}`,
      credit: '© X',
    });
  });

  it('reserves a line for the credit', () => {
    const plain = { place: 'Home', when: 'now' };
    expect(captionHeight({ ...plain, credit: '©' }) - captionHeight(plain)).toBe(16);
  });

  it('names files after the module', () => {
    expect(['Hourly forecast', 'Sun & moon', '7-day temperature history'].map(shareFileName)).toEqual([
      'wx-hourly-forecast.png',
      'wx-sun-moon.png',
      'wx-7-day-temperature-history.png',
    ]);
  });
});

describe('coveredWindow', () => {
  it('is what the strips and the caption leave of the picture', () => {
    expect(coveredWindow(800, { header: 55, footer: 200 }, { credit: '© Map' })).toEqual({ top: 67, height: 800 - 67 - 200 - 62 });
    expect(coveredWindow(800.4, {}, {})).toEqual({ top: 12, height: 801 - 12 - 46 });
  });

  it('keeps some of a very low view', () => {
    expect(coveredWindow(300, { header: 55, footer: 200 }, { credit: '© Map' }).height).toBe(120);
  });
});
