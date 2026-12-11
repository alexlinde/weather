import { describe, it, expect, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { AlertBody } from './AlertDetailScreen';
import type { AlertDetail } from '../alerts.utils';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-router', () => ({ useRouter: () => ({}), useLocalSearchParams: () => ({}) }));

const alert: AlertDetail = {
  id: 'w1',
  event: 'Severe Thunderstorm Warning',
  severity: 'Severe',
  urgency: 'Immediate',
  certainty: 'Observed',
  headline: 'Severe Thunderstorm Warning issued until 4:15 PM',
  areaDesc: 'Nevada, CA; Placer, CA',
  sent: '2026-12-11T15:30:00-08:00',
  onset: null,
  expires: null,
  ends: '2026-12-11T16:15:00-08:00',
  senderName: 'NWS Sacramento CA',
  description: 'At 330 PM, a severe thunderstorm was located...',
  instruction: 'Move to an interior room.',
  parameters: { maxHailSize: '1.00', maxWindGust: '60 MPH' },
  hasPolygon: true,
};

describe('AlertBody', () => {
  it('shows headline, area, times, tags, description and instructions', async () => {
    await render(<AlertBody alert={alert} onShowOnRadar={() => {}} />);
    expect(screen.getByTestId('alert-detail-event')).toHaveTextContent('Severe Thunderstorm Warning');
    expect(screen.getByTestId('alert-detail-severity')).toHaveTextContent('Severe · Immediate · Observed');
    expect(screen.getByTestId('alert-detail-area')).toHaveTextContent('Nevada, CA; Placer, CA');
    expect(screen.getByTestId('alert-detail-ends')).toBeTruthy();
    expect(screen.queryByTestId('alert-detail-onset')).toBeNull();
    expect(screen.getByTestId('alert-detail-tags')).toHaveTextContent(/Hail 1\.00 in.*Wind 60 mph/);
    expect(screen.getByTestId('alert-detail-description')).toBeTruthy();
    expect(screen.getByTestId('alert-detail-instruction')).toHaveTextContent('Move to an interior room.');
  });

  it('"Show on radar" calls back', async () => {
    const onShow = jest.fn();
    await render(<AlertBody alert={alert} onShowOnRadar={onShow} />);
    await fireEvent.press(screen.getByTestId('alert-show-on-radar'));
    expect(onShow).toHaveBeenCalled();
  });
});
