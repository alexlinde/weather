import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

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

  it('shows every alert, and no rows while hidden', async () => {
    const alerts = [pa('a', 'Winter Storm Warning'), pa('b', 'Wind Advisory'), pa('c', 'Flood Watch'), pa('d', 'Freeze Watch')];
    const { rerender } = await render(<AlertRows alerts={alerts} />);
    expect(screen.getByTestId('alert-rows-item-0-event')).toHaveTextContent('Winter Storm Warning');
    expect(screen.getByTestId('alert-rows-item-3')).toBeTruthy();
    await rerender(<AlertRows alerts={alerts} hidden />);
    expect(screen.queryByTestId('alert-rows-item-0')).toBeNull();
    await rerender(<AlertRows alerts={alerts} />);
    expect(screen.getByTestId('alert-rows-item-3')).toBeTruthy();
  });

  it('styles its animated card with `style`: on web an animated view ignores classes', async () => {
    await render(<AlertRows alerts={[pa('a', 'Wind Advisory')]} />);
    const card = screen.getByTestId('alert-rows');
    expect(card).toHaveStyle({ overflow: 'hidden' });
    expect(StyleSheet.flatten(card.props.style).backgroundColor).toBeTruthy();
    expect(card.props.className).toBeUndefined();
  });

  it('cannot hide the "Alerts unavailable" row', async () => {
    await render(<AlertRows alerts={[]} unavailable hidden />);
    expect(screen.getByTestId('alerts-unavailable')).toBeTruthy();
  });

  it('puts the until-time in its own label, without a separator', async () => {
    const end = new Date(Date.now() + 3600_000).toISOString();
    await render(<AlertRows alerts={[{ ...pa('a', 'Wind Advisory'), ends: end }]} />);
    expect(screen.getByTestId('alert-rows-item-0-event')).toHaveTextContent('Wind Advisory');
    expect(screen.getByTestId('alert-rows-item-0-until')).toHaveTextContent(/^until /);
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it('opens the alert detail on tap', async () => {
    await render(<AlertRows alerts={[pa('urn:1', 'Tornado Warning')]} />);
    await fireEvent.press(screen.getByTestId('alert-rows-item-0'));
    expect(mockPush).toHaveBeenCalledWith('/alert?id=urn%3A1');
  });

  it('shows one "Alerts unavailable" row when the load failed and none are known; tap retries', async () => {
    const onRetry = jest.fn();
    await render(<AlertRows alerts={[]} unavailable onRetry={onRetry} />);
    expect(screen.getByTestId('alerts-unavailable')).toHaveTextContent(/Alerts unavailable/);
    fireEvent.press(screen.getByTestId('alerts-unavailable'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('keeps showing known alerts even when unavailable is set', async () => {
    await render(<AlertRows alerts={[pa('a', 'Wind Advisory')]} unavailable />);
    expect(screen.queryByTestId('alerts-unavailable')).toBeNull();
    expect(screen.getByTestId('alert-rows-item-0-event')).toHaveTextContent('Wind Advisory');
  });
});
