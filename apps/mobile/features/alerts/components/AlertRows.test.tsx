import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { AlertRows } from './AlertRows';
import type { PointAlert } from '../alerts.utils';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: (h: string) => mockPush(h) }) }));

const pa = (id: string, event: string): PointAlert => ({
  id,
  event,
  severity: 'Severe',
  urgency: 'Expected',
  areaDesc: '',
  references: [],
  parameters: {},
});

beforeEach(() => {
  mockPush.mockClear();
});

describe('AlertRows', () => {
  it('renders nothing without alerts', async () => {
    await render(<AlertRows alerts={[]} />);
    expect(screen.queryByTestId('alert-rows')).toBeNull();
  });

  it('shows two rows and "N more", which expands', async () => {
    const alerts = [pa('a', 'Winter Storm Warning'), pa('b', 'Wind Advisory'), pa('c', 'Flood Watch'), pa('d', 'Freeze Watch')];
    await render(<AlertRows alerts={alerts} />);
    expect(screen.getByTestId('alert-rows-item-0-event')).toHaveTextContent('Winter Storm Warning');
    expect(screen.getByTestId('alert-rows-item-1')).toBeTruthy();
    expect(screen.queryByTestId('alert-rows-item-2')).toBeNull();
    expect(screen.getByTestId('alert-rows-more')).toHaveTextContent('2 more');
    await fireEvent.press(screen.getByTestId('alert-rows-more'));
    expect(screen.getByTestId('alert-rows-item-3')).toBeTruthy();
    expect(screen.queryByTestId('alert-rows-more')).toBeNull();
  });

  it('opens the alert detail on tap', async () => {
    await render(<AlertRows alerts={[pa('urn:1', 'Tornado Warning')]} />);
    await fireEvent.press(screen.getByTestId('alert-rows-item-0'));
    expect(mockPush).toHaveBeenCalledWith('/alert?id=urn%3A1');
  });
});
