import Constants from 'expo-constants';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { apiFetch } from '../../shared/lib/api-client';
import { useAppForeground } from '../../shared/lib/useAppForeground';
import { isOutdated } from './version.utils';

interface ConfigWithMin {
  minAppVersion?: string | null;
}

/**
 * Native only (web is always the current build): true when the backend's
 * `/api/config` `minAppVersion` is newer than this build. Checked on launch and
 * on foreground; a failed fetch never changes the result (never blocks the app).
 */
export function useUpdateRequired(): boolean {
  const [required, setRequired] = useState(false);
  const running = useRef(false);

  const check = useCallback(async () => {
    if (Platform.OS === 'web' || running.current) return;
    running.current = true;
    try {
      const cfg = await apiFetch<ConfigWithMin | null>('/api/config');
      if (cfg && typeof cfg === 'object') {
        setRequired(isOutdated(Constants.expoConfig?.version, cfg.minAppVersion));
      }
    } catch {
      // Offline / backend down: keep the current state.
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);
  useAppForeground(() => void check());

  return required;
}
