import { describe, it, expect, beforeEach, jest } from '@jest/globals';

import { decideAlertList, useHiddenAlertsStore } from './hiddenAlerts.store';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const a = (id: string, references: string[] = []) => ({ id, references });
const state = () => useHiddenAlertsStore.getState();

describe('decideAlertList', () => {
  it('shows when nothing was hidden', () => {
    expect(decideAlertList(undefined, [a('A')])).toEqual({ hidden: false, remembered: null });
  });

  it('stays hidden for the same alerts, and when one ends', () => {
    expect(decideAlertList(['A', 'B'], [a('A'), a('B')]).hidden).toBe(true);
    expect(decideAlertList(['A', 'B'], [a('B')])).toEqual({ hidden: true, remembered: ['B'] });
  });

  it('keeps an update hidden, through a chain A -> B -> C that references only the previous one', () => {
    const b = decideAlertList(['A'], [a('B', ['A'])]);
    expect(b).toEqual({ hidden: true, remembered: ['A', 'B'] });
    const c = decideAlertList(b.remembered!, [a('C', ['B'])]);
    expect(c).toEqual({ hidden: true, remembered: ['B', 'C'] });
  });

  it('opens for a new alert, also next to hidden ones', () => {
    expect(decideAlertList(['A'], [a('A'), a('N', ['X'])])).toEqual({ hidden: false, remembered: null });
  });

  it('has nothing to remember once every alert ended', () => {
    expect(decideAlertList(['A'], [])).toEqual({ hidden: false, remembered: null });
  });
});

describe('useHiddenAlertsStore', () => {
  beforeEach(() => {
    useHiddenAlertsStore.setState({ byLocation: {}, hasHydrated: true });
  });

  it('hides and shows per location', () => {
    state().hide('home', [a('B', ['A'])]);
    state().hide('cabin', [a('Z')]);
    expect(state().byLocation).toEqual({ home: ['A', 'B'], cabin: ['Z'] });
    state().show('home');
    expect(state().byLocation).toEqual({ cabin: ['Z'] });
  });

  it('reconciles the loaded location only and drops deleted ones', () => {
    state().hide('home', [a('A')]);
    state().hide('cabin', [a('Z')]);
    state().hide('gone', [a('G')]);
    state().reconcile('home', [a('B', ['A'])], ['home', 'cabin']);
    expect(state().byLocation).toEqual({ home: ['A', 'B'], cabin: ['Z'] });
    state().reconcile('home', [a('N')], ['home', 'cabin']);
    expect(state().byLocation).toEqual({ cabin: ['Z'] });
  });

  it('does nothing before hydration', () => {
    useHiddenAlertsStore.setState({ byLocation: { home: ['A'] }, hasHydrated: false });
    state().reconcile('home', [a('N')], ['home']);
    expect(state().byLocation).toEqual({ home: ['A'] });
  });
});
