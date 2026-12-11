import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { getPointAlerts } from '../alerts.api';
import type { PointAlert } from '../alerts.utils';
import { _resetPointAlertsInflight, usePointAlertsStore } from '../pointAlerts.store';
import { AlertBanner } from './AlertBanner';

jest.mock('../alerts.api', () => ({
  getPointAlerts: jest.fn(),
  getActiveWarnings: jest.fn(),
}));

const getAlerts = getPointAlerts as jest.MockedFunction<typeof getPointAlerts>;

function alert(id: string, event: string, extra: Partial<PointAlert> = {}): PointAlert {
  return {
    id,
    event,
    severity: 'Severe',
    urgency: 'Immediate',
    areaDesc: 'Some County',
    headline: `${event} issued for Some County`,
    description: 'Radar indicated rotation.',
    instruction: 'Take shelter now.',
    expires: new Date(Date.now() + 3600_000).toISOString(),
    ...extra,
  };
}

function respond(alerts: PointAlert[]) {
  getAlerts.mockResolvedValue({ alerts, updated: '2026-12-11T18:00:00Z', stale: false });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  getAlerts.mockReset();
  _resetPointAlertsInflight();
  usePointAlertsStore.setState({ byPoint: {}, expandAlertId: null });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('AlertBanner', () => {
  it('renders nothing when there are no alerts', async () => {
    respond([]);
    await render(<AlertBanner lat={35.1} lon={-97.4} />);
    await flush();
    expect(getAlerts).toHaveBeenCalledWith(35.1, -97.4);
    expect(screen.queryByTestId('alert-banner')).toBeNull();
  });

  it('renders nothing without coordinates (and does not fetch)', async () => {
    await render(<AlertBanner lat={null} lon={undefined} />);
    await flush();
    expect(getAlerts).not.toHaveBeenCalled();
    expect(screen.queryByTestId('alert-banner')).toBeNull();
  });

  it('shows each alert with its event color, most severe first, with headline and expiry', async () => {
    respond([
      alert('wsw', 'Winter Storm Warning', { severity: 'Moderate' }),
      alert('tor', 'Tornado Warning', { severity: 'Extreme' }),
    ]);
    await render(<AlertBanner lat={35.1} lon={-97.4} />);
    await flush();
    expect(screen.getByTestId('alert-banner')).toBeTruthy();
    expect(screen.getByTestId('alert-banner-item-0-event').props.children).toBe('Tornado Warning');
    expect(screen.getByTestId('alert-banner-item-1-event').props.children).toBe('Winter Storm Warning');
    expect(screen.getByTestId('alert-banner-item-0-headline').props.children).toBe(
      'Tornado Warning issued for Some County',
    );
    expect(screen.getByTestId('alert-banner-item-0-until').props.children).toMatch(/^until /);
    const flat = (style: unknown) => Object.assign({}, ...[style].flat(3).filter(Boolean));
    // The event color marks the hazard swatch; the text stays in theme roles.
    expect(flat(screen.getByTestId('alert-banner-item-0-swatch').props.style).backgroundColor).toBe('#FF0000');
    expect(flat(screen.getByTestId('alert-banner-item-1-swatch').props.style).backgroundColor).toBe('#FF69B4');
  });

  it('expands to show the description and instruction', async () => {
    respond([alert('tor', 'Tornado Warning')]);
    await render(<AlertBanner lat={35.1} lon={-97.4} />);
    await flush();
    expect(screen.queryByTestId('alert-banner-item-0-description')).toBeNull();
    await fireEvent.press(screen.getByTestId('alert-banner-item-0'));
    expect(screen.getByTestId('alert-banner-item-0-description').props.children).toBe('Radar indicated rotation.');
    expect(screen.getByTestId('alert-banner-item-0-instruction').props.children).toBe('Take shelter now.');
    await fireEvent.press(screen.getByTestId('alert-banner-item-0'));
    expect(screen.queryByTestId('alert-banner-item-0-description')).toBeNull();
  });

  it('expands the alert a tapped notification asked for, once', async () => {
    respond([alert('wsw', 'Winter Storm Warning'), alert('tor', 'Tornado Warning', { severity: 'Extreme' })]);
    usePointAlertsStore.getState().expandAlert('wsw');
    await render(<AlertBanner lat={35.1} lon={-97.4} />);
    await flush();
    // Sorted: tor first, wsw second.
    expect(screen.queryByTestId('alert-banner-item-0-description')).toBeNull();
    expect(screen.getByTestId('alert-banner-item-1-description')).toBeTruthy();
    expect(usePointAlertsStore.getState().expandAlertId).toBeNull();
  });

  it('refreshes every 2 minutes and on location change', async () => {
    respond([alert('tor', 'Tornado Warning')]);
    await render(<AlertBanner lat={35.1} lon={-97.4} />);
    await flush();
    expect(getAlerts).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(120_000);
    });
    await flush();
    expect(getAlerts).toHaveBeenCalledTimes(2);

    respond([]);
    await screen.rerender(<AlertBanner lat={40.7} lon={-74} />);
    await flush();
    expect(getAlerts).toHaveBeenLastCalledWith(40.7, -74);
    expect(screen.queryByTestId('alert-banner')).toBeNull();
  });
});
