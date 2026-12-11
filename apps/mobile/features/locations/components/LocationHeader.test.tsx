import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { LocationHeader } from './LocationHeader';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: (h: string) => mockPush(h) }) }));

beforeEach(() => {
  mockPush.mockClear();
});

describe('LocationHeader', () => {
  it('the name opens the Locations screen', async () => {
    await render(<LocationHeader name="Cabin" />);
    expect(screen.getByTestId('location-header-name')).toHaveTextContent('Cabin');
    await fireEvent.press(screen.getByTestId('location-header-switcher'));
    expect(mockPush).toHaveBeenCalledWith('/locations');
  });

  it('keeps the settings button', async () => {
    await render(<LocationHeader name="Home" />);
    await fireEvent.press(screen.getByTestId('settings-button'));
    expect(mockPush).toHaveBeenCalledWith('/locations');
  });

  it('shows the alert pill only with alerts', async () => {
    const onPress = jest.fn();
    const { rerender } = await render(<LocationHeader name="Home" alertCount={0} />);
    expect(screen.queryByTestId('location-header-alerts')).toBeNull();
    await rerender(<LocationHeader name="Home" alertCount={3} onAlertsPress={onPress} />);
    expect(screen.getByTestId('location-header-alerts')).toHaveTextContent(/3$/);
    await fireEvent.press(screen.getByTestId('location-header-alerts'));
    expect(onPress).toHaveBeenCalled();
  });
});
