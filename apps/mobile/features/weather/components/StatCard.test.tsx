import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { StatCard } from './StatCard';

describe('StatCard', () => {
  it('renders label, value and unit', async () => {
    await render(<StatCard label="Humidity" value={65} unit="%" />);
    expect(screen.getByText('Humidity')).toBeTruthy();
    expect(screen.getByText('65')).toBeTruthy();
    expect(screen.getByText('%')).toBeTruthy();
  });

  it('renders nothing when value is null (missing sensor)', async () => {
    await render(<StatCard label="Pressure" value={null} unit="inHg" testID="card" />);
    expect(screen.queryByTestId('card')).toBeNull();
    expect(screen.queryByText('Pressure')).toBeNull();
  });

  it('renders optional sub text when provided', async () => {
    await render(<StatCard label="Precip Rate" value={0.05} unit="in/hr" sub="Total: 0.2 in" />);
    expect(screen.getByText('Total: 0.2 in')).toBeTruthy();
  });

  it('does not render sub text when omitted', async () => {
    await render(<StatCard label="UV" value={3} />);
    expect(screen.queryByText(/Total/)).toBeNull();
  });
});
