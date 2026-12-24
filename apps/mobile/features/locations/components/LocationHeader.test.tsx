import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { LocationHeader } from './LocationHeader';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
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

  it('marks the current location with its icon and says so', async () => {
    const { rerender } = await render(<LocationHeader name="Truckee" isCurrent />);
    expect(screen.getByTestId('location-header-name')).toHaveTextContent('Truckee');
    expect(screen.getByTestId('location-header-current-icon')).toBeTruthy();
    const label = () => screen.getByTestId('location-header-switcher').props.accessibilityLabel;
    expect(label()).toBe('Truckee, current location. Switch location');
    // City not known yet.
    await rerender(<LocationHeader name="Current location" isCurrent />);
    expect(label()).toBe('Current location. Switch location');
    await rerender(<LocationHeader name="Cabin" />);
    expect(label()).toBe('Cabin. Switch location');
    expect(screen.queryByTestId('location-header-current-icon')).toBeNull();
  });

  it('the gear opens the Settings screen', async () => {
    await render(<LocationHeader name="Home" />);
    await fireEvent.press(screen.getByTestId('settings-button'));
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });

  it('shows the alert pill only with alerts', async () => {
    const { rerender } = await render(<LocationHeader name="Home" alertCount={0} />);
    expect(screen.queryByTestId('location-header-alerts')).toBeNull();
    await rerender(<LocationHeader name="Home" alertCount={1} />);
    expect(screen.getByTestId('location-header-alerts')).toHaveTextContent(/1$/);
  });

  it('the pill hides and shows the list, from one alert on', async () => {
    const onToggle = jest.fn();
    const { rerender } = await render(<LocationHeader name="Home" alertCount={1} onToggleAlerts={onToggle} />);
    const pill = screen.getByTestId('location-header-alerts');
    expect(pill.props.accessibilityLabel).toBe('1 active alert, hide');
    expect(pill.props.accessibilityState).toMatchObject({ expanded: true });
    await fireEvent.press(pill);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    await rerender(<LocationHeader name="Home" alertCount={4} alertsExpanded={false} onToggleAlerts={onToggle} />);
    expect(screen.getByTestId('location-header-alerts').props.accessibilityLabel).toBe('4 active alerts, show');
    // One chevron that turns (180°) rather than a swapped glyph.
    expect(screen.getByTestId('location-header-alerts-chevron-down')).toBeTruthy();
  });
});
