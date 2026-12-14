import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';

import { DENSE_MAX_FONT_SCALE } from '../theme/fontScale';
import { DenseText } from './DenseText';

describe('DenseText', () => {
  it('caps the text scale at the dense maximum', async () => {
    await render(<DenseText testID="t">12.5 mm</DenseText>);
    expect(screen.getByTestId('t').props.maxFontSizeMultiplier).toBe(DENSE_MAX_FONT_SCALE);
    expect(screen.getByTestId('t').props.allowFontScaling).not.toBe(false);
  });

  it('lets a caller set a lower cap (the display temperature does not scale)', async () => {
    await render(<DenseText testID="t" maxFontSizeMultiplier={1}>68</DenseText>);
    expect(screen.getByTestId('t').props.maxFontSizeMultiplier).toBe(1);
  });
});
