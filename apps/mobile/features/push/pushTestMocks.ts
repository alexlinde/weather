/**
 * Test-only state behind the expo-notifications / expo-device / expo-constants
 * mocks used by the push tests. Each test file wires them with:
 *
 *   jest.mock('expo-notifications', () => require('./pushTestMocks').mockNotifications);
 *   jest.mock('expo-device', () => require('./pushTestMocks').mockDevice);
 *   jest.mock('expo-constants', () => require('./pushTestMocks').mockConstants);
 */
import { jest } from '@jest/globals';

export interface MockResponse {
  actionIdentifier: string;
  notification: { request: { identifier: string; content: { data: unknown } } };
}

type ResponseListener = (r: MockResponse) => void;

export const DEFAULT_ACTION = 'expo.modules.notifications.actions.DEFAULT';

export const mockEnv = {
  projectId: 'proj-123' as string | null,
  isDevice: true,
  granted: false,
  status: 'undetermined' as 'granted' | 'denied' | 'undetermined',
  canAskAgain: true,
  grantOnRequest: true,
  token: 'ExponentPushToken[device-token-1]',
  lastResponse: null as MockResponse | null,
  listeners: [] as ResponseListener[],
};

export const mockNotifications = {
  __esModule: true,
  DEFAULT_ACTION_IDENTIFIER: DEFAULT_ACTION,
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({
    granted: mockEnv.granted,
    status: mockEnv.status,
    canAskAgain: mockEnv.canAskAgain,
  })),
  requestPermissionsAsync: jest.fn(async () => {
    mockEnv.granted = mockEnv.grantOnRequest;
    mockEnv.status = mockEnv.grantOnRequest ? 'granted' : 'denied';
    return { granted: mockEnv.granted, status: mockEnv.status, canAskAgain: false };
  }),
  getExpoPushTokenAsync: jest.fn(async (_opts: { projectId: string }) => ({
    type: 'expo',
    data: mockEnv.token,
  })),
  getLastNotificationResponseAsync: jest.fn(async () => mockEnv.lastResponse),
  addNotificationResponseReceivedListener: jest.fn((listener: ResponseListener) => {
    mockEnv.listeners.push(listener);
    return {
      remove: () => {
        mockEnv.listeners = mockEnv.listeners.filter((l) => l !== listener);
      },
    };
  }),
};

export const mockDevice = {
  get isDevice(): boolean {
    return mockEnv.isDevice;
  },
};

export const mockConstants = {
  __esModule: true,
  default: {
    get expoConfig() {
      return { extra: { eas: { projectId: mockEnv.projectId } } };
    },
    easConfig: null,
  },
};

export function tapResponse(id: string, data: unknown): MockResponse {
  return { actionIdentifier: DEFAULT_ACTION, notification: { request: { identifier: id, content: { data } } } };
}

export function resetMockEnv(): void {
  Object.assign(mockEnv, {
    projectId: 'proj-123',
    isDevice: true,
    granted: false,
    status: 'undetermined',
    canAskAgain: true,
    grantOnRequest: true,
    token: 'ExponentPushToken[device-token-1]',
    lastResponse: null,
    listeners: [],
  });
  mockNotifications.getPermissionsAsync.mockClear();
  mockNotifications.requestPermissionsAsync.mockClear();
  mockNotifications.getExpoPushTokenAsync.mockClear();
  mockNotifications.getLastNotificationResponseAsync.mockClear();
  mockNotifications.addNotificationResponseReceivedListener.mockClear();
}
