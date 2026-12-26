import { describe, expect, it } from '@jest/globals';

import { createColorRampData } from './colors';
import fixture from './radarProducts.fixture.json';
import {
  buildProductLut,
  decodeByte,
  displayValue,
  formatProductValue,
  isCategorical,
  legendColor,
  productChipLabel,
  productEmptyText,
  productLegendRows,
  rampColorAt,
  REFLECTIVITY_FALLBACK,
  type RadarProduct,
  type RadarProductsResponse,
} from './radarProducts.utils';

// Snapshot of GET /api/radar/products (backend registry).
const registry = (fixture as RadarProductsResponse).products;
const byId = (id: string): RadarProduct => {
  const p = registry.find((x) => x.id === id);
  if (!p) throw new Error(`missing ${id}`);
  return p;
};

describe('product codec', () => {
  it('decodes bytes as offset + (byte - 1) * scale, byte 0 = no data', () => {
    const mesh = byId('mesh');
    expect(decodeByte(mesh.codec, 0)).toBeNull();
    expect(decodeByte(mesh.codec, 1)).toBe(0);
    expect(decodeByte(mesh.codec, 11)).toBeCloseTo(3.0);
  });

  it('reflectivity codec matches the historical b/2 - 30', () => {
    const refl = byId('reflectivity');
    for (let b = 1; b < 256; b++) expect(decodeByte(refl.codec, b)).toBe(b / 2 - 30);
    expect(REFLECTIVITY_FALLBACK.codec).toEqual(refl.codec);
  });
});

describe('buildProductLut', () => {
  it('reflectivity registry entry reproduces createColorRampData() byte for byte', () => {
    const lut = buildProductLut(byId('reflectivity'));
    const ref = createColorRampData();
    expect(lut.length).toBe(1024);
    expect(Array.from(lut)).toEqual(Array.from(ref));
  });

  it('byte 0 and values below the first stop are transparent; above the last clamps', () => {
    const vil = byId('vil');
    const lut = buildProductLut(vil);
    expect(Array.from(lut.subarray(0, 4))).toEqual([0, 0, 0, 0]);
    // byte 2 = 0.3 kg/m², below the first stop (9.95)
    expect(lut[2 * 4 + 3]).toBe(0);
    // Codec range beyond the last stop clamps to it.
    const clamp = buildProductLut({
      codec: { offset: 0, scale: 1 },
      ramp: [
        { value: 10, r: 0, g: 0, b: 0, a: 255 },
        { value: 20, r: 10, g: 20, b: 30, a: 200.4 },
      ],
    });
    expect(Array.from(clamp.subarray(255 * 4, 256 * 4))).toEqual([10, 20, 30, 200]);
    expect(clamp[10 * 4 + 3]).toBe(0); // byte 10 = 9, below the first stop
  });

  it('keeps hard ramp steps between adjacent bytes (no blending across a step)', () => {
    // MESH steps from blue (25.0 mm) to green (25.4 mm); the codec step is 0.3 mm.
    const mesh = byId('mesh');
    const lut = buildProductLut(mesh);
    const rgb = (b: number) => Array.from(lut.subarray(b * 4, b * 4 + 3));
    const blue = 84; // 24.9 mm
    const green = 86; // 25.5 mm
    expect(decodeByte(mesh.codec, blue)).toBeCloseTo(24.9);
    expect(decodeByte(mesh.codec, green)).toBeCloseTo(25.5);
    expect(rgb(blue)[2]).toBeGreaterThan(250);
    expect(rgb(blue)[1]).toBeLessThan(20);
    expect(rgb(green)[1]).toBeGreaterThan(250);
    expect(rgb(green)[2]).toBeLessThan(20);
  });

  it('every product builds a 256-entry LUT with opaque colors above its first stop', () => {
    for (const p of registry.filter((r) => !isCategorical(r))) {
      const lut = buildProductLut(p);
      const firstByte = Array.from({ length: 255 }, (_, i) => i + 1).find(
        (b) => (decodeByte(p.codec, b) ?? -Infinity) >= p.ramp[0].value,
      );
      expect(firstByte).toBeDefined();
      expect(lut[firstByte! * 4 + 3]).toBeGreaterThan(0);
    }
  });
});

describe('categorical product (precipitation type)', () => {
  const type = byId('preciptype');

  it('is the only one, and its bytes are the codes', () => {
    expect(registry.filter(isCategorical).map((p) => p.id)).toEqual(['preciptype']);
    expect(isCategorical(null)).toBe(false);
    for (const code of [1, 3, 6, 7, 10, 91, 96]) expect(decodeByte(type.codec, code)).toBe(code);
  });

  it('colors every code with its category, opaque, and nothing else', () => {
    const lut = buildProductLut(type);
    const colored = Array.from({ length: 256 }, (_, b) => b).filter((b) => lut[b * 4 + 3] > 0);
    expect(colored).toEqual([1, 3, 6, 7, 10, 91, 96]);
    const rgba = (b: number) => Array.from(lut.subarray(b * 4, b * 4 + 4));
    expect(rgba(10)).toEqual(rgba(1));
    expect(rgba(96)).toEqual(rgba(6));
    expect(new Set([1, 3, 6, 7].map((b) => rgba(b).join())).size).toBe(4);
    const snow = type.categories!.find((c) => c.label === 'Snow')!;
    expect(rgba(3)).toEqual([snow.r, snow.g, snow.b, 255]);
  });

  it('reads out the name of the type', () => {
    const text = (b: number | null) => formatProductValue(type, b);
    expect([1, 10, 91].map(text)).toEqual(['Rain', 'Rain', 'Rain']);
    expect([6, 96].map(text)).toEqual(['Convective rain', 'Convective rain']);
    expect(text(3)).toBe('Snow');
    expect(text(7)).toBe('Rain and hail');
    expect(text(0)).toBe('None');
    expect(text(null)).toBe('—');
    expect(text(42)).toBe('Unknown type');
  });

  it('has a legend row per category and its own empty note', () => {
    expect(productLegendRows(type).map((r) => r.label)).toEqual(['Rain', 'Convective rain', 'Snow', 'Rain and hail']);
    expect(productEmptyText(type)).toBe('No precipitation in view');
  });
});

describe('rampColorAt', () => {
  const ramp = [
    { value: 0, r: 0, g: 0, b: 0, a: 0 },
    { value: 10, r: 100, g: 200, b: 255, a: 255 },
  ];
  it('interpolates linearly and rounds to nearest', () => {
    expect(rampColorAt(ramp, 5)).toEqual([50, 100, 128, 128]);
  });
  it('is null below the first stop and clamps above the last', () => {
    expect(rampColorAt(ramp, -1)).toBeNull();
    expect(rampColorAt(ramp, 99)).toEqual([100, 200, 255, 255]);
  });
});

describe('legend', () => {
  it('uses the registry ticks with the ramp color at each tick', () => {
    const mesh = byId('mesh');
    const rows = productLegendRows(mesh);
    expect(rows.map((r) => r.label)).toEqual(mesh.legend.map((t) => t.label));
    const c = rampColorAt(mesh.ramp, mesh.legend[0].value)!;
    expect(rows[0].color).toBe(`rgb(${c[0]},${c[1]},${c[2]})`);
    expect(legendColor(mesh, -5)).toBe('transparent');
  });
});

describe('formatProductValue', () => {
  it('keeps reflectivity output identical', () => {
    const refl = byId('reflectivity');
    expect(formatProductValue(refl, 145)).toBe('42.5 dBZ');
    expect(formatProductValue(refl, 0)).toBe('No echo');
    expect(formatProductValue(refl, null)).toBe('—');
    expect(formatProductValue(REFLECTIVITY_FALLBACK, 145)).toBe('42.5 dBZ');
  });

  it('formats products in display units with the registry decimals', () => {
    const mesh = byId('mesh');
    // byte 86 = 25.5 mm = 1.00 in
    expect(displayValue(mesh, 86)).toBeCloseTo(25.5 / 25.4);
    expect(formatProductValue(mesh, 86)).toBe(`1.00 ${mesh.display_units}`);
    expect(formatProductValue(mesh, 0)).toBe('None');
    expect(formatProductValue(byId('echotop18'), 101)).toBe('33 kft'); // 10 km
    expect(formatProductValue(null, 5)).toBe('—');
  });

  it('short chip labels', () => {
    expect(registry.map(productChipLabel)).toEqual([
      'Reflectivity',
      'Hail',
      'VIL',
      'Echo tops',
      'Rotation',
      'Rain 1h',
      'Rain / snow',
    ]);
    expect(productChipLabel({ id: 'posh', label: 'POSH' })).toBe('POSH');
  });
});
