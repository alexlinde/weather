import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { CurrentCard } from './CurrentCard';

describe('CurrentCard', () => {
  it('phone: a card without a title, spaced from what is above it', async () => {
    await render(<CurrentCard topGap={8} testID="current"><Text>18</Text></CurrentCard>);
    expect(screen.queryByText('Current observations')).toBeNull();
    expect(screen.getByTestId('current')).toHaveStyle({ paddingTop: 8 });
    expect(screen.getByTestId('current-card')).not.toHaveStyle({ flexGrow: 1 });
  });

  it('desktop: titled, and grows to the height of the row', async () => {
    await render(<CurrentCard fill testID="current"><Text>18</Text></CurrentCard>);
    expect(screen.getByText('Current observations')).toBeTruthy();
    expect(screen.getByTestId('current')).toHaveStyle({ flexGrow: 1 });
    expect(screen.getByTestId('current-card')).toHaveStyle({ flexGrow: 1 });
  });
});
