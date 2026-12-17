import { describe, it, expect } from '@jest/globals';
import { palette, typeScale, cssVariables, toChannels } from './tokens';
import { themeFor, withAlpha } from './theme';

/** WCAG 2.x contrast ratio. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe('theme tokens', () => {
  it('defines the same roles in both schemes', () => {
    expect(Object.keys(palette.light).sort()).toEqual(Object.keys(palette.dark).sort());
  });

  it.each(['light', 'dark'] as const)('text roles meet WCAG AA (4.5:1) on bg, surface and surface-2 in %s', (scheme) => {
    const p = palette[scheme];
    for (const fg of ['text-1', 'text-2', 'text-3', 'accent', 'precip', 'danger', 'warning'] as const) {
      for (const bg of ['bg', 'surface', 'surface-2'] as const) {
        expect(contrast(p[fg], p[bg])).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(p['on-accent'], p.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps every type size at 12 pt or more', () => {
    for (const [size] of Object.values(typeScale)) expect(size).toBeGreaterThanOrEqual(12);
  });

  it('emits CSS variables as rgb channels', () => {
    expect(toChannels('#0b0d10')).toBe('11 13 16');
    expect(cssVariables('dark')['--color-bg']).toBe('11 13 16');
    expect(cssVariables('light')['--color-scrim']).toBe(palette.light.scrim);
  });

  it('themeFor and withAlpha', () => {
    expect(themeFor('dark').colors.bg).toBe(palette.dark.bg);
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255,0,0,0.5)');
  });
});
