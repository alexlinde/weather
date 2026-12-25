import { beforeEach, describe, expect, it } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';

import { useRadarViewStore } from './radarView.store';
import { useWallScale, WALL_SCALE } from './useWallScale';

const scale = () => useRadarViewStore.getState().verticalExaggeration;
const set = (v: number, auto: boolean) => useRadarViewStore.getState().setStyle({ verticalExaggeration: v, autoScale: auto });
const setAuto = (v: number) => set(v, true);
const setup = (open: boolean) =>
  renderHook((p: { open: boolean }) => useWallScale(p.open, setAuto), { initialProps: { open } });

describe('useWallScale', () => {
  beforeEach(() => set(1, true));

  it('raises the scale while a slice is open, and puts it back', async () => {
    const h = await setup(false);
    expect(scale()).toBe(1);
    await h.rerender({ open: true });
    expect(scale()).toBe(WALL_SCALE);
    await h.rerender({ open: false });
    expect(scale()).toBe(1);
  });

  it('puts it back when the screen is left', async () => {
    const h = await setup(true);
    expect(scale()).toBe(WALL_SCALE);
    await h.unmount();
    expect(scale()).toBe(1);
  });

  it.each([1, 3, WALL_SCALE])("keeps the user's %dx, also when it is a value the app would set", async (v) => {
    const h = await setup(true);
    await act(async () => set(v, false));
    await h.rerender({ open: false });
    expect(scale()).toBe(v);
    await h.rerender({ open: true });
    expect(scale()).toBe(v);
    await h.unmount();
    expect(scale()).toBe(v);
  });
});
