import { useCallback, useEffect, useRef, useState } from 'react';
import * as Updates from 'expo-updates';
import { errorMessage, type UpdateCheckState } from './appVersion.utils';

/**
 * Settings → Check for update (native release builds): check → download → "Restart to apply"
 * (`Updates.reloadAsync`). `press` does whichever step the state calls for.
 */
export function useUpdateCheck(): { state: UpdateCheckState; press: () => void } {
  const [state, setState] = useState<UpdateCheckState>({ kind: 'idle' });
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const set = useCallback((s: UpdateCheckState) => {
    if (mounted.current) setState(s);
  }, []);

  const check = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    set({ kind: 'checking' });
    try {
      const result = await Updates.checkForUpdateAsync();
      if (!result.isAvailable) {
        set({ kind: 'up-to-date' });
        return;
      }
      set({ kind: 'downloading' });
      const fetched = await Updates.fetchUpdateAsync();
      set(fetched.isNew || fetched.isRollBackToEmbedded ? { kind: 'ready' } : { kind: 'up-to-date' });
    } catch (err) {
      set({ kind: 'error', message: errorMessage(err) });
    } finally {
      busy.current = false;
    }
  }, [set]);

  const restart = useCallback(async () => {
    try {
      await Updates.reloadAsync();
    } catch (err) {
      set({ kind: 'error', message: errorMessage(err) });
    }
  }, [set]);

  const press = useCallback(() => {
    void (state.kind === 'ready' ? restart() : check());
  }, [state.kind, restart, check]);

  return { state, press };
}
