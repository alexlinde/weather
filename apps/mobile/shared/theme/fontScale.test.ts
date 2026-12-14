import { describe, it, expect } from '@jest/globals';

import { DENSE_MAX_FONT_SCALE, denseFontScale } from './fontScale';

describe('denseFontScale', () => {
  it('follows the system text size between 1 and the dense cap', () => {
    expect(denseFontScale(1)).toBe(1);
    // iOS XL
    expect(denseFontScale(1.118)).toBeCloseTo(1.118);
    // iOS XXL and the accessibility sizes stop at the cap
    expect(denseFontScale(1.235)).toBe(DENSE_MAX_FONT_SCALE);
    expect(denseFontScale(3.571)).toBe(DENSE_MAX_FONT_SCALE);
  });

  it('keeps the nominal column widths for smaller text and bad input', () => {
    expect(denseFontScale(0.823)).toBe(1);
    expect(denseFontScale(undefined)).toBe(1);
    expect(denseFontScale(Number.NaN)).toBe(1);
  });
});
