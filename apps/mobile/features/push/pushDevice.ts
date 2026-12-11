/**
 * Web stub: push notifications are native only (the UI is hidden on web).
 * Native: pushDevice.native.ts.
 */
export type PermissionState = 'granted' | 'denied' | 'undetermined';

export const PUSH_SUPPORTED = false;

export function getProjectId(): string | null {
  return null;
}

export function isPhysicalDevice(): boolean {
  return false;
}

export function devicePlatform(): 'ios' | 'android' {
  return 'ios';
}

export async function getPermission(_request: boolean): Promise<PermissionState> {
  return 'denied';
}

export async function getPushToken(_projectId: string): Promise<string> {
  throw new Error('Push notifications are not supported on web');
}

export function openNotificationSettings(): void {}
