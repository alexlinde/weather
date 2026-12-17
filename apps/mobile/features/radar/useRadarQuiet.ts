/**
 * useRadarQuiet — whether the dashboard map is compact (weather quiet, see
 * `radarQuiet.utils.ts`), the nearest echo for its label, and the user's
 * expand. Reads the newest radar frame's overview through the controller, the
 * nowcast and hourly stores for the location, the shared pin and the Settings
 * mode.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { HourlyPoint } from '@weather-cloud/shared';

import { useAppForeground } from '../../shared/lib/useAppForeground';
import { useHourlyStore } from '../hourly/hourly.store';
import { pointKey, useNowcastStore } from '../nowcast/nowcast.store';
import { useDashboardRadarStore } from './dashboardRadar.store';
import type { RadarController } from './RadarController';
import {
  INITIAL_COMPACT_STATE,
  nextCompactState,
  QUIET_MIN_BYTE,
  quietDecision,
  type NearestEcho,
} from './radarQuiet.utils';
import { useRadarViewStore } from './radarView.store';
import { REFLECTIVITY } from './radarProducts.utils';
import { useNow } from './useNow';
import type { ViewMode } from './types';

interface RadarQuietOpts {
  controller: RadarController;
  lat: number;
  lon: number;
  locationKey?: string;
  viewMode: ViewMode;
  product: string;
  /** Loop length / newest frame changes re-scan (the scan itself is memoized per frame). */
  frameCount: number;
  interacting: boolean;
}

interface EchoState {
  key: string;
  echo: NearestEcho | null | undefined;
  frameTime: string | null;
}

const echoKey = (e: NearestEcho | null | undefined, t: string | null) =>
  `${e === undefined ? 'u' : e === null ? 'n' : `${e.km.toFixed(1)}|${e.bearingDeg.toFixed(0)}|${e.maxDbz}`}|${t ?? ''}`;

const EMPTY_HOURS: readonly HourlyPoint[] = [];

export function useRadarQuiet({ controller, lat, lon, locationKey, viewMode, product, frameCount, interacting }: RadarQuietOpts) {
  const now = useNow();
  const mode = useDashboardRadarStore((s) => s.mode);
  const pinSet = useRadarViewStore((s) => s.pin !== null);
  const point = pointKey(lat, lon);
  const nowcast = useNowcastStore((s) => {
    const e = locationKey ? s.byLocation[locationKey] : undefined;
    return e?.point === point ? e.data ?? undefined : undefined;
  });
  const hourly = useHourlyStore((s) => {
    const e = locationKey ? s.byLocation[locationKey] : undefined;
    // A moved location's old forecast doesn't count (key = "lat,lon|units|station").
    if (!e || (e.key !== null && !e.key.startsWith(`${point}|`))) return undefined;
    if (e.covered === false) return null;
    return e.data ? e.data.hours ?? EMPTY_HOURS : undefined;
  });

  // Nearest echo in the newest frame: re-read when data loads (view listener) or the loop changes;
  // state only changes when the answer does, so camera moves don't re-render.
  const [echo, setEcho] = useState<EchoState>({ key: '', echo: undefined, frameTime: null });
  useEffect(() => {
    const read = () => {
      const e = controller.scene.nearestEcho(lon, lat, Infinity, QUIET_MIN_BYTE);
      const t = controller.scene.newestFrameTime();
      const key = echoKey(e, t);
      setEcho((prev) => (prev.key === key ? prev : { key, echo: e, frameTime: t }));
    };
    read();
    return controller.onViewChange(read);
  }, [controller, lat, lon, viewMode, product, frameCount]);

  const decision = quietDecision({
    reflectivityComposite: viewMode === 'composite' && product === REFLECTIVITY,
    nearestEcho: echo.echo,
    frameTime: echo.frameTime,
    nowcast,
    hourly,
    pinSet,
    interacting,
    nowMs: now,
  });

  const [state, dispatch] = useReducer(nextCompactState, INITIAL_COMPACT_STATE, (s) => ({ ...s, armedAt: Date.now() }));

  // Shrink triggers: location change (also forgets a user expand), foreground, a new Settings mode.
  const lastKey = useRef(locationKey);
  useEffect(() => {
    if (lastKey.current === locationKey) return;
    lastKey.current = locationKey;
    dispatch({ type: 'locationChange', nowMs: Date.now() });
  }, [locationKey]);
  const lastMode = useRef(mode);
  useEffect(() => {
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    dispatch({ type: 'arm', nowMs: Date.now() });
  }, [mode]);
  useAppForeground(() => dispatch({ type: 'arm', nowMs: Date.now() }));

  useEffect(() => {
    dispatch({ type: 'evaluate', decision, mode, nowMs: Date.now() });
  }, [decision, mode, now, state.armed]);

  const expand = useCallback(() => dispatch({ type: 'userExpand' }), []);

  return { compact: state.compact, echo: echo.echo, decision, expand };
}
