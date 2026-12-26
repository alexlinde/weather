import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';

import fixture from '../radarProducts.fixture.json';
import type { RadarProductsResponse } from '../radarProducts.utils';
import type { RadarController } from '../RadarController';
import { RadarProductNote } from './RadarProductNote';

const products = (fixture as RadarProductsResponse).products;
const mesh = products.find((p) => p.id === 'mesh')!;
const refl = products.find((p) => p.id === 'reflectivity')!;

const ctl = (coverage: 'data' | 'empty' | 'unavailable' | 'unknown') =>
  ({ onViewChange: () => () => {}, productCoverage: () => coverage }) as unknown as RadarController;

describe('RadarProductNote', () => {
  it('shows the empty note for a product with nothing in view', async () => {
    await render(<RadarProductNote controller={ctl('empty')} frameIndex={0} product={mesh} />);
    expect(screen.getByTestId('radar-product-note').props.children).toBe('No hail detected in view');
  });

  it.each(['data', 'unavailable', 'unknown'] as const)('stays hidden when coverage is %s', async (c) => {
    await render(<RadarProductNote controller={ctl(c)} frameIndex={0} product={mesh} />);
    expect(screen.queryByTestId('radar-product-note')).toBeNull();
  });

  it('names precipitation for the type layer', async () => {
    const type = products.find((p) => p.id === 'preciptype')!;
    await render(<RadarProductNote controller={ctl('empty')} frameIndex={0} product={type} />);
    expect(screen.getByTestId('radar-product-note').props.children).toBe('No precipitation in view');
  });

  it('never shows for reflectivity', async () => {
    await render(<RadarProductNote controller={ctl('empty')} frameIndex={0} product={refl} />);
    expect(screen.queryByTestId('radar-product-note')).toBeNull();
  });
});
