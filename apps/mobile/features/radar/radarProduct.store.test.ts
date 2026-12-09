import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';

import fixture from './radarProducts.fixture.json';
import { RADAR_PRODUCT_STORAGE_KEY, selectActiveProduct, useRadarProductStore } from './radarProduct.store';
import { _resetRadarProductsCache } from './radarProducts.api';
import type { RadarProductsResponse } from './radarProducts.utils';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const registry = (fixture as RadarProductsResponse).products;
const state = () => useRadarProductStore.getState();

describe('radarProduct.store', () => {
  beforeEach(() => {
    useRadarProductStore.setState({ product: 'reflectivity', registry: null });
    _resetRadarProductsCache();
  });

  it('defaults to reflectivity', () => {
    expect(state().product).toBe('reflectivity');
    expect(selectActiveProduct(state())).toBeNull();
  });

  it('selects a product and resolves its registry entry', () => {
    state().setRegistry(registry);
    state().setProduct('mesh');
    expect(state().product).toBe('mesh');
    expect(selectActiveProduct(state())?.id).toBe('mesh');
  });

  it('falls back to reflectivity when the persisted product is unknown to the server', () => {
    state().setProduct('gone');
    state().setRegistry(registry);
    expect(state().product).toBe('reflectivity');
  });

  it('persists only the product id', async () => {
    state().setRegistry(registry);
    state().setProduct('vil');
    await new Promise((r) => setTimeout(r, 0));
    const raw = await AsyncStorage.getItem(RADAR_PRODUCT_STORAGE_KEY);
    expect(JSON.parse(raw ?? '{}').state).toEqual({ product: 'vil' });
  });

  it('loads the registry once', async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, json: async () => fixture }));
    const g = globalThis as { fetch: unknown };
    const prev = g.fetch;
    g.fetch = fetchMock;
    try {
      await state().loadRegistry('http://api');
      await state().loadRegistry('http://api');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(state().registry?.map((p) => p.id)).toEqual(registry.map((p) => p.id));
    } finally {
      g.fetch = prev;
    }
  });
});
