import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import type { AppVersionInfo } from './appVersion.utils';

/** Reads version / build / commit and the running update from expo-constants and expo-updates (all already in the binary). */
export function readAppVersionInfo(): AppVersionInfo {
  const web = Platform.OS === 'web';
  const info: AppVersionInfo = {
    version: Constants.expoConfig?.version ?? null,
    build: Constants.platform?.ios?.buildNumber ?? null,
    // Inlined at bundle time (eas update / web export); see docs/IOS.md.
    commit: process.env.EXPO_PUBLIC_GIT_SHA || null,
    web,
    dev: __DEV__,
    updatesEnabled: false,
    isEmbeddedLaunch: true,
    updateId: null,
    createdAt: null,
    channel: null,
  };
  if (web) return info;
  try {
    info.updatesEnabled = Updates.isEnabled;
    info.isEmbeddedLaunch = Updates.isEmbeddedLaunch;
    info.updateId = Updates.updateId;
    info.createdAt = Updates.createdAt;
    info.channel = Updates.channel || null;
  } catch {
    // expo-updates unavailable (Expo Go): show the version only.
  }
  return info;
}
