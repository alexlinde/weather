import { describe, it, expect, beforeEach } from '@jest/globals';
import { useEffect } from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { Text, View } from 'react-native';

import { DashboardGrid } from './DashboardGrid';
import type { DashboardLayout } from '../useDashboardLayout';

// Stand-in for the GL map: counts mounts and unmounts (a remount would dispose the GL context).
let mapMounts = 0;
let mapUnmounts = 0;
function FakeMap() {
  useEffect(() => {
    mapMounts += 1;
    return () => {
      mapUnmounts += 1;
    };
  }, []);
  return <View testID="slot-map" />;
}

const slot = (id: string) => <Text testID={`slot-${id}`}>{id}</Text>;

function Grid({ layout }: { layout: DashboardLayout }) {
  return (
    <DashboardGrid
      layout={layout}
      header={slot('header')}
      alerts={slot('alerts')}
      error={null}
      top={
        <>
          {slot('hero')}
          {slot('today')}
        </>
      }
      forecast={slot('forecast')}
      map={<FakeMap />}
      hourly={slot('hourly')}
      sunMoon={slot('sunMoon')}
      history={slot('history')}
    />
  );
}

/** Slot ids in document (visual, for a column) order. */
function slotOrder(): string[] {
  return screen
    .getAllByTestId(/^slot-/)
    .map((el) => String(el.props.testID).replace('slot-', ''));
}

beforeEach(() => {
  mapMounts = 0;
  mapUnmounts = 0;
});

describe('DashboardGrid', () => {
  it('phone: keeps the single-column order, capped at 720', async () => {
    await render(<Grid layout="phone" />);
    expect(slotOrder()).toEqual(['header', 'alerts', 'hero', 'today', 'map', 'hourly', 'forecast', 'sunMoon', 'history']);
    expect(screen.getByTestId('dashboard-grid')).toHaveStyle({ width: '100%', maxWidth: 720 });
    expect(screen.queryByTestId('dashboard-top-right')).toBeNull();
    expect(screen.getByTestId('dashboard-top-row')).not.toHaveStyle({ flexDirection: 'row' });
  });

  it('desktop: forecast in the top row right column, sun & moon | history below, capped at 1280', async () => {
    await render(<Grid layout="desktop" />);
    expect(screen.getByTestId('dashboard-grid')).toHaveStyle({ maxWidth: 1280 });
    expect(screen.getByTestId('dashboard-top-row')).toHaveStyle({ flexDirection: 'row', alignItems: 'stretch' });
    const left = within(screen.getByTestId('dashboard-top-left'));
    expect(left.getByTestId('slot-hero')).toBeTruthy();
    expect(left.getByTestId('slot-today')).toBeTruthy();
    expect(within(screen.getByTestId('dashboard-top-right')).getByTestId('slot-forecast')).toBeTruthy();
    expect(screen.getByTestId('dashboard-bottom-row')).toHaveStyle({ flexDirection: 'row', alignItems: 'stretch' });
    expect(within(screen.getByTestId('dashboard-bottom-left')).getByTestId('slot-sunMoon')).toBeTruthy();
    expect(within(screen.getByTestId('dashboard-bottom-right')).getByTestId('slot-history')).toBeTruthy();
    expect(slotOrder()).toEqual(['header', 'alerts', 'hero', 'today', 'forecast', 'map', 'hourly', 'sunMoon', 'history']);
  });

  it('never remounts the map when the layout switches (1280 → 800 → 1280)', async () => {
    const { rerender } = await render(<Grid layout="desktop" />);
    const mapEl = screen.getByTestId('slot-map');
    await rerender(<Grid layout="phone" />);
    await rerender(<Grid layout="desktop" />);
    expect(mapMounts).toBe(1);
    expect(mapUnmounts).toBe(0);
    expect(screen.getByTestId('slot-map')).toBe(mapEl);
  });
});
