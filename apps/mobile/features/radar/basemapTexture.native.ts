/**
 * Native basemap tile loader (iOS/Android).
 *
 * Downloads each tile ourselves into our own cache directory and only keeps it
 * when the response really is an image (HTTP 200 + image/* content type), then
 * hands the local file to expo-three's loadAsync, which uploads it through
 * expo-gl. Before, loadAsync downloaded the URL itself via expo-asset, which
 * caches whatever came back by URL: a transient 502 page (the backend restarting
 * during a deploy) or a 429 was cached as the tile, drawn black, and never
 * refetched. The cache directory is versioned so those poisoned files are not
 * reused.
 */
import * as THREE from 'three';
import * as FileSystem from 'expo-file-system/legacy';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - expo-three ships its own (loose) types
import { loadAsync } from 'expo-three';

import { isImageResponse, tileCacheName } from './basemapTexture.utils';

const CACHE_DIR = `${FileSystem.cacheDirectory ?? ''}basemap-v2/`;
let dirReady: Promise<void> | null = null;

function ensureDir(): Promise<void> {
  if (!dirReady) {
    dirReady = FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true }).catch(() => undefined);
  }
  return dirReady;
}

async function removeQuietly(uri: string): Promise<void> {
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // ignore
  }
}

/** Local file for the tile, downloading and validating it if needed; null on any failure. */
async function cachedTile(url: string): Promise<string | null> {
  await ensureDir();
  const file = `${CACHE_DIR}${tileCacheName(url)}`;
  const info = await FileSystem.getInfoAsync(file);
  if (info.exists && (info.size ?? 0) > 0) return file;
  const part = `${file}.part`;
  try {
    const res = await FileSystem.downloadAsync(url, part);
    if (!isImageResponse(res.status, res.headers)) {
      await removeQuietly(part);
      return null;
    }
    await FileSystem.moveAsync({ from: part, to: file });
    return file;
  } catch {
    await removeQuietly(part);
    return null;
  }
}

export async function loadRasterTexture(
  url: string,
  _signal?: AbortSignal,
): Promise<THREE.Texture | null> {
  const file = await cachedTile(url);
  if (!file) return null;
  try {
    const tex: THREE.Texture = await loadAsync(file);
    if (!tex) {
      await removeQuietly(file);
      return null;
    }
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  } catch (err) {
    // A file that will not decode is dropped, so the next attempt downloads it again.
    await removeQuietly(file);
    // eslint-disable-next-line no-console
    console.warn('basemap load failed (native)', url, err);
    return null;
  }
}
