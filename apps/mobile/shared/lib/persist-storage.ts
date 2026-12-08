import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StateStorage } from 'zustand/middleware';

// During the web static export (expo-router `output: "static"`) screens are
// rendered in Node, where AsyncStorage's web backend (localStorage) does not
// exist. Use an empty, async no-op storage there; real persistence happens
// in the browser and on device.
const noopStorage: StateStorage = {
  getItem: async () => null,
  setItem: async () => undefined,
  removeItem: async () => undefined,
};

/** Storage for zustand `persist`: AsyncStorage (localStorage on web), SSR-safe. */
export function getPersistStorage(): StateStorage {
  if (Platform.OS === 'web' && typeof window === 'undefined') return noopStorage;
  return AsyncStorage;
}
