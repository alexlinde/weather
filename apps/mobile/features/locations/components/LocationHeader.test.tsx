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

  it('the gear opens the Settings screen', async () => {
    await render(<LocationHeader name="Home" />);
    await fireEvent.press(screen.getByTestId('settings-button'));
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });

  it('shows the alert pill only with alerts; with ≤ 2 it is a badge', async () => {
    const onToggle = jest.fn();
    const { rerender } = await render(<LocationHeader name="Home" alertCount={0} />);
    expect(screen.queryByTestId('location-header-alerts')).toBeNull();
    await rerender(<LocationHeader name="Home" alertCount={2} onToggleAlerts={onToggle} />);
    const pill = screen.getByTestId('location-header-alerts');
    expect(pill).toHaveTextContent(/2$/);
    expect(pill.props.accessibilityRole).toBeUndefined();
    expect(pill.props.accessibilityLabel).toBe('2 active alerts');
  });

  it('with more than 2 alerts the pill toggles the expanded list', async () => {
    const onToggle = jest.fn();
    const { rerender } = await render(<LocationHeader name="Home" alertCount={3} onToggleAlerts={onToggle} />);
    const pill = screen.getByTestId('location-header-alerts');
    expect(pill.props.accessibilityLabel).toBe('3 active alerts, show all');
    await fireEvent.press(pill);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    await rerender(<LocationHeader name="Home" alertCount={3} alertsExpanded onToggleAlerts={onToggle} />);
    expect(screen.getByTestId('location-header-alerts').props.accessibilityLabel).toBe('3 active alerts, show fewer');
    // One chevron that turns (180°) rather than a swapped glyph.
    expect(screen.getByTestId('location-header-alerts-chevron-up')).toBeTruthy();
  });
});
