/**
 * Radar product selection (persisted) and the product registry (session only).
 *
 * Products are 2D only: the radar controller switches to composite when a
 * non-reflectivity product is picked in 3D/volume, and sets the product back
 * to reflectivity when the user switches to 3D/volume.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getPersistStorage } from '../../shared/lib/persist-storage';
import { fetchRadarProducts } from './radarProducts.api';
import { REFLECTIVITY, type ProductId, type RadarProduct } from './radarProducts.utils';

export const RADAR_PRODUCT_STORAGE_KEY = 'weather.radar.product';

interface RadarProductState {
  product: ProductId;
  /** Registry from /api/radar/products, in server order; null until loaded. */
  registry: RadarProduct[] | null;
  setProduct: (id: ProductId) => void;
  setRegistry: (products: RadarProduct[]) => void;
  /** Fetch the registry once (no-op if loaded). Resolves true once loaded, false on failure (the caller may retry). */
  loadRegistry: (apiBase: string) => Promise<boolean>;
}

export const useRadarProductStore = create<RadarProductState>()(
  persist(
    (set, get) => ({
      product: REFLECTIVITY,
      registry: null,
      setProduct: (id) => {
        if (get().product !== id) set({ product: id });
      },
      setRegistry: (products) => {
        const { product } = get();
        // A persisted product the server no longer offers falls back to reflectivity.
        const known = products.some((p) => p.id === product);
        set({ registry: products, product: known ? product : REFLECTIVITY });
      },
      loadRegistry: async (apiBase) => {
        if (get().registry) return true;
        try {
          get().setRegistry(await fetchRadarProducts(apiBase));
          return true;
        } catch (err) {
          // eslint-disable-next-line no-console
          console.warn('radar product registry load failed', err);
          return false;
        }
      },
    }),
    {
      name: RADAR_PRODUCT_STORAGE_KEY,
      storage: createJSONStorage(() => getPersistStorage()),
      partialize: (s) => ({ product: s.product }),
      merge: (persisted, current) => {
        const p = (persisted as { product?: unknown } | undefined)?.product;
        return { ...current, product: typeof p === 'string' && p ? p : current.product };
      },
    },
  ),
);

/** The registry entry of the selected product, or null (registry not loaded / unknown id). */
export function selectActiveProduct(s: Pick<RadarProductState, 'product' | 'registry'>): RadarProduct | null {
  return s.registry?.find((p) => p.id === s.product) ?? null;
}
