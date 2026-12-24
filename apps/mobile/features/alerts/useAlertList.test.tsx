import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';

import type { PointAlert } from './alerts.utils';
import { useHiddenAlertsStore } from './hiddenAlerts.store';
import { pointKey, usePointAlertsStore } from './pointAlerts.store';
import { useAlertList } from './useAlertList';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const pa = (id: string, references: string[] = []): PointAlert => ({
  id,
  event: 'Wind Advisory',
  severity: 'Moderate',
  urgency: 'Expected',
  areaDesc: '',
  references,
  parameters: {},
});

const entry = (alerts: PointAlert[], loadedAt: number, error: string | null = null) => ({
  byPoint: { [pointKey(1, 2)]: { alerts, stale: false, error, loadedAt } },
});

beforeEach(() => {
  useHiddenAlertsStore.setState({ byLocation: {}, hasHydrated: true });
  usePointAlertsStore.setState({ byPoint: {} });
});

describe('useAlertList', () => {
  it('is hidden until the stored choice is read', async () => {
    useHiddenAlertsStore.setState({ hasHydrated: false });
    const { result } = await renderHook(() => useAlertList('home', 1, 2, [pa('A')]));
    expect(result.current.hidden).toBe(true);
  });

  it('keeps the stored choice through a pending or failed load', async () => {
    useHiddenAlertsStore.setState({ byLocation: { home: ['A'] } });
    await renderHook(() => useAlertList('home', 1, 2, []));
    await act(async () => usePointAlertsStore.setState(entry([], 0, 'offline')));
    expect(useHiddenAlertsStore.getState().byLocation).toEqual({ home: ['A'] });
  });

  it('toggles, and a new alert opens the list and forgets the choice', async () => {
    usePointAlertsStore.setState(entry([pa('A')], 1));
    const { result, rerender } = await renderHook(
      (alerts: PointAlert[]) => useAlertList('home', 1, 2, alerts),
      { initialProps: [pa('A')] },
    );
    expect(result.current.hidden).toBe(false);
    await act(async () => result.current.toggle());
    expect(result.current.hidden).toBe(true);
    const next = [pa('A'), pa('N')];
    await act(async () => usePointAlertsStore.setState(entry(next, 2)));
    await rerender(next);
    expect(result.current.hidden).toBe(false);
    expect(useHiddenAlertsStore.getState().byLocation).toEqual({});
  });
});
