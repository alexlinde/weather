import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import * as THREE from 'three';

import { BasemapLayer, basemapUrlTemplate } from './BasemapLayer';
import { RadarCamera } from './RadarCamera';
import { LIGHT_BASEMAP_TINT, radarGLTheme, tintHex } from './radarTheme';
import { palette } from '../../shared/theme/theme';

interface FakeTex {
  url: string;
  dispose: jest.Mock;
}

const created: FakeTex[] = [];
const pending: { url: string; resolve: (t: FakeTex) => void }[] = [];

jest.mock('./basemapTexture', () => ({
  loadRasterTexture: (url: string) =>
    new Promise((resolve) => {
      pending.push({
        url,
        resolve: (t) => resolve(t),
      });
    }),
}));

function flushLoads(): Promise<void> {
  for (const p of pending.splice(0)) {
    const tex = { url: p.url, dispose: jest.fn() };
    created.push(tex);
    p.resolve(tex);
  }
  return new Promise((r) => setTimeout(r, 0));
}

function camera(): RadarCamera {
  const c = new RadarCamera();
  c.setViewport(400, 300, 1);
  c.jumpTo({ center: { lng: -120, lat: 39 }, zoom: 7 });
  return c;
}

beforeEach(() => {
  created.length = 0;
  pending.length = 0;
});

describe('basemapUrlTemplate', () => {
  it('picks the MapTiler style per scheme', () => {
    const cfg = { maptiler_api_key: 'k', stadia_api_key: '', default_station: 'X' };
    expect(basemapUrlTemplate(cfg, 'dark')).toContain('/maps/streets-v2-dark/');
    expect(basemapUrlTemplate(cfg, 'light')).toContain('/maps/streets-v2-light/');
  });

  it('uses the backend proxy when a proxy base is given (native)', () => {
    const cfg = { maptiler_api_key: 'k', stadia_api_key: '', default_station: 'X' };
    expect(basemapUrlTemplate(cfg, 'dark', 'https://wx.example/')).toBe(
      'https://wx.example/api/basemap/streets-v2-dark/{z}/{x}/{y}.png',
    );
    expect(basemapUrlTemplate(cfg, 'light', 'http://localhost:8000')).toBe(
      'http://localhost:8000/api/basemap/streets-v2-light/{z}/{x}/{y}.png',
    );
    // The key never appears in a proxy URL.
    expect(basemapUrlTemplate(cfg, 'dark', 'https://wx.example')).not.toContain('key=');
  });

  it('has no source until the config has loaded, and none without a key', () => {
    const noKey = { maptiler_api_key: '', stadia_api_key: '', default_station: 'X' };
    expect(basemapUrlTemplate(null, 'dark')).toBeNull();
    expect(basemapUrlTemplate(null, 'light', 'https://wx.example')).toBeNull();
    expect(basemapUrlTemplate(noKey, 'dark')).toBeNull();
    expect(basemapUrlTemplate(noKey, 'light', 'https://wx.example')).toBeNull();
  });
});

describe('BasemapLayer scheme swap', () => {
  it('disposes every old texture and loads the new style', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 'dark/{z}/{x}/{y}', isMobile: false, requestRepaint: () => {} });
    const cam = camera();
    layer.update(cam);
    await flushLoads();
    const oldTextures = created.slice();
    expect(oldTextures.length).toBeGreaterThan(0);
    expect(layer.textureCount).toBe(oldTextures.length);

    layer.setTemplate('light/{z}/{x}/{y}');
    expect(layer.textureCount).toBe(0);
    for (const t of oldTextures) expect(t.dispose).toHaveBeenCalledTimes(1);

    layer.update(cam);
    await flushLoads();
    const fresh = created.slice(oldTextures.length);
    expect(fresh.length).toBe(oldTextures.length);
    expect(fresh.every((t) => t.url.startsWith('light/'))).toBe(true);
    expect(layer.textureCount).toBe(fresh.length);
  });

  it('fetches nothing without a source, then loads once one is set', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: null, isMobile: false, requestRepaint: () => {} });
    const cam = camera();
    layer.update(cam);
    expect(pending.length).toBe(0);
    layer.setTemplate('dark/{z}/{x}/{y}');
    layer.update(cam);
    await flushLoads();
    expect(created.length).toBeGreaterThan(0);
    expect(created.every((t) => t.url.startsWith('dark/'))).toBe(true);
  });

  it('discards loads that finish after the swap', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 'dark/{z}/{x}/{y}', isMobile: false, requestRepaint: () => {} });
    layer.update(camera());
    expect(pending.length).toBeGreaterThan(0);
    layer.setTemplate('light/{z}/{x}/{y}');
    await flushLoads(); // the in-flight dark tiles resolve now
    expect(layer.textureCount).toBe(0);
    for (const t of created) expect(t.dispose).toHaveBeenCalledTimes(1);
  });

  it('does not refetch a failed tile every frame: retries after a backoff', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 'fail/{z}/{x}/{y}', isMobile: false, requestRepaint: () => {} });
    const cam = camera();
    layer.update(cam);
    const first = pending.length;
    expect(first).toBeGreaterThan(0);
    // Every load fails (e.g. a 502 while the backend restarts).
    for (const p of pending.splice(0)) (p.resolve as unknown as (t: null) => void)(null);
    await new Promise((r) => setTimeout(r, 0));
    layer.update(cam);
    layer.update(cam);
    expect(pending.length).toBe(0); // within the backoff: nothing requested again
    const now = Date.now();
    const spy = jest.spyOn(Date, 'now').mockReturnValue(now + 2_500);
    layer.update(cam);
    expect(pending.length).toBe(first); // after 2 s each tile is retried once
    spy.mockRestore();
    await flushLoads();
    expect(layer.textureCount).toBe(first);
  });

  it('applies the tint to tile materials', () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 't/{z}/{x}/{y}', isMobile: false, requestRepaint: () => {} });
    layer.update(camera());
    layer.setTint(0.5);
    const mats = scene.children.map((m) => (m as THREE.Mesh).material as THREE.MeshBasicMaterial);
    expect(mats.length).toBeGreaterThan(0);
    expect(mats.every((m) => m.color.r === 0.5 && m.color.g === 0.5 && m.color.b === 0.5)).toBe(true);
  });
});

describe('BasemapLayer zoom fallback (no clear-color flash)', () => {
  const visibleMeshes = (scene: THREE.Scene) =>
    scene.children.filter((m) => m.visible && ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).map);

  it('keeps drawing the loaded parent level while the zoomed-in tiles load', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 't/{z}/{x}/{y}', isMobile: false, requestRepaint: () => {} });
    const cam = camera();
    layer.update(cam);
    await flushLoads();
    expect(layer.fallbackKeys).toEqual([]);

    cam.jumpTo({ zoom: 8 });
    layer.update(cam);
    // z8 tiles requested but not loaded: z7 tiles stand in, under the wanted level.
    expect(pending.length).toBeGreaterThan(0);
    expect(layer.fallbackKeys.length).toBeGreaterThan(0);
    expect(layer.fallbackKeys.every((k) => k.startsWith('7/'))).toBe(true);
    const stand = visibleMeshes(scene);
    expect(stand.length).toBe(layer.fallbackKeys.length);
    expect(stand.every((m) => m.renderOrder < 0)).toBe(true);

    await flushLoads();
    layer.update(cam);
    expect(layer.fallbackKeys).toEqual([]);
    expect(visibleMeshes(scene).every((m) => m.renderOrder === 0)).toBe(true);
  });

  it('uses an ancestor several levels up on a fast zoom-in', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 't/{z}/{x}/{y}', isMobile: false, requestRepaint: () => {} });
    const cam = camera();
    layer.update(cam);
    await flushLoads();
    cam.jumpTo({ zoom: 10 });
    layer.update(cam);
    expect(layer.fallbackKeys.length).toBeGreaterThan(0);
    expect(layer.fallbackKeys.every((k) => k.startsWith('7/'))).toBe(true);
  });

  it('uses the loaded child level while zooming out', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 't/{z}/{x}/{y}', isMobile: false, requestRepaint: () => {} });
    const cam = camera();
    cam.jumpTo({ zoom: 8 });
    layer.update(cam);
    await flushLoads();
    cam.jumpTo({ zoom: 7 });
    layer.update(cam);
    expect(layer.fallbackKeys.length).toBeGreaterThan(0);
    expect(layer.fallbackKeys.every((k) => k.startsWith('8/'))).toBe(true);
  });

  it('never evicts a texture that is standing in', async () => {
    const scene = new THREE.Scene();
    const layer = new BasemapLayer(scene, { template: 't/{z}/{x}/{y}', isMobile: true, requestRepaint: () => {} });
    const cam = camera();
    layer.update(cam);
    await flushLoads();
    const parents = created.slice();
    for (const z of [8, 9]) {
      cam.jumpTo({ zoom: z });
      layer.update(cam);
    }
    await flushLoads();
    for (const t of parents) {
      if (layer.fallbackKeys.some((k) => t.url.endsWith(k))) expect(t.dispose).not.toHaveBeenCalled();
    }
    layer.dispose();
    expect(scene.children.length).toBe(0);
  });
});

describe('radarGLTheme', () => {
  it('clears to surface-2 under the basemap tint (no bright flash in light mode)', () => {
    expect(radarGLTheme('dark').clearColor).toBe(palette.dark['surface-2']);
    const light = radarGLTheme('light').clearColor;
    expect(light).toBe(tintHex(palette.light['surface-2'], LIGHT_BASEMAP_TINT));
    const lum = (h: string) => parseInt(h.slice(1, 3), 16);
    expect(lum(light)).toBeLessThan(lum(palette.light['surface-2']) - 20);
    expect(tintHex('#808080', 1)).toBe('#808080');
  });

  it('derives GL chrome colors from the scheme', () => {
    const dark = radarGLTheme('dark');
    const light = radarGLTheme('light');
    expect(dark.clearColor).not.toBe(light.clearColor);
    expect(dark.basemapTint).toBe(1);
    expect(light.basemapTint).toBe(LIGHT_BASEMAP_TINT);
    expect(light.warningHalo[3]).toBeGreaterThan(0);
  });
});
