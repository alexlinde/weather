/**
 * Native push plumbing (expo-notifications / expo-device). Web gets the stub
 * in pushDevice.ts, so the web bundle never loads these modules.
 */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';

import { resolveProjectId } from './push.utils';

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export const PUSH_SUPPORTED = true;

export function getProjectId(): string | null {
  return resolveProjectId(Constants);
}

export function isPhysicalDevice(): boolean {
  return Device.isDevice;
}

export function devicePlatform(): 'ios' | 'android' {
  return Platform.OS === 'android' ? 'android' : 'ios';
}

/** Current permission; prompts only when `request` is true (never on launch). */
export async function getPermission(request: boolean): Promise<PermissionState> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return 'granted';
  if (!request) return current.status === 'undetermined' ? 'undetermined' : 'denied';
  if (!current.canAskAgain) return 'denied';
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted ? 'granted' : 'denied';
}

export async function getPushToken(projectId: string): Promise<string> {
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  return data;
}

export function openNotificationSettings(): void {
  void Linking.openSettings();
}
