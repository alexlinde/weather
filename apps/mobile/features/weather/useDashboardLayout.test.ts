import { describe, it, expect, afterEach, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { DESKTOP_LAYOUT_PX, dashboardLayoutFor, useDashboardLayout } from './useDashboardLayout';

const mockWindow = { width: 390 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWindow.width, height: 900, scale: 2, fontScale: 1 }),
}));

function mockWindowWidth(width: number) {
  mockWindow.width = width;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('dashboardLayoutFor', () => {
  it('is desktop on web from 1024 px', () => {
    expect(DESKTOP_LAYOUT_PX).toBe(1024);
    expect(dashboardLayoutFor('web', 1023)).toBe('phone');
    expect(dashboardLayoutFor('web', 1024)).toBe('desktop');
    expect(dashboardLayoutFor('web', 1920)).toBe('desktop');
  });

  it('is always phone on native (iPad excluded by design)', () => {
    expect(dashboardLayoutFor('ios', 1366)).toBe('phone');
    expect(dashboardLayoutFor('android', 1280)).toBe('phone');
  });
});

describe('useDashboardLayout', () => {
  it('follows the window width on web', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    mockWindowWidth(1023);
    const narrow = await renderHook(() => useDashboardLayout());
    expect(narrow.result.current).toBe('phone');
    mockWindowWidth(1024);
    const wide = await renderHook(() => useDashboardLayout());
    expect(wide.result.current).toBe('desktop');
  });

  it('stays phone on native at any width', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    mockWindowWidth(1366);
    const { result } = await renderHook(() => useDashboardLayout());
    expect(result.current).toBe('phone');
  });
});
