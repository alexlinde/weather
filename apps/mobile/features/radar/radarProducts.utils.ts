/**
 * Radar product registry helpers: codec decode, color-ramp LUT, legend colors
 * and readout formatting. The registry itself comes from GET /api/radar/products
 * (the backend is the single source of truth); these are pure functions of it.
 */
import type { ApiComponents } from '@weather-cloud/shared';

export type RadarProduct = ApiComponents['schemas']['RadarProduct'];
export type RadarProductsResponse = ApiComponents['schemas']['RadarProductsResponse'];
export type ProductCodec = ApiComponents['schemas']['ProductCodec'];
export type ProductRampStop = ApiComponents['schemas']['ProductRampStop'];

export type ProductId = string;

/** Reflectivity is the default product and the only one in 3D/volume. */
export const REFLECTIVITY: ProductId = 'reflectivity';

/** byte → physical value (byte 0 = no data → null). */
export function decodeByte(codec: ProductCodec, byte: number): number | null {
  if (!(byte > 0)) return null;
  return codec.offset + (byte - 1) * codec.scale;
}

/**
 * RGBA (0–255 each, rounded) of a ramp at a physical value: linear between
 * stops, transparent below the first stop, clamped above the last. Null when
 * transparent.
 */
export function rampColorAt(
  ramp: readonly ProductRampStop[],
  value: number,
): [number, number, number, number] | null {
  if (ramp.length === 0 || !(value >= ramp[0].value)) return null;
  const last = ramp[ramp.length - 1];
  if (value >= last.value) {
    return [Math.round(last.r), Math.round(last.g), Math.round(last.b), Math.round(last.a)];
  }
  for (let i = 0; i < ramp.length - 1; i++) {
    const s0 = ramp[i];
    const s1 = ramp[i + 1];
    if (value >= s0.value && value < s1.value) {
      const t = (value - s0.value) / (s1.value - s0.value);
      const lerp = (a: number, b: number) => Math.round(a + (b - a) * t);
      return [lerp(s0.r, s1.r), lerp(s0.g, s1.g), lerp(s0.b, s1.b), lerp(s0.a, s1.a)];
    }
  }
  return null;
}

/**
 * 256×1 RGBA lookup table indexed by tile byte: entry b is the ramp color at
 * the codec value of byte b. Byte 0 (no data) is always transparent.
 */
export function buildProductLut(product: Pick<RadarProduct, 'codec' | 'ramp'>): Uint8Array<ArrayBuffer> {
  const lut = new Uint8Array(256 * 4);
  for (let b = 1; b < 256; b++) {
    const v = decodeByte(product.codec, b);
    if (v == null) continue;
    const c = rampColorAt(product.ramp, v);
    if (!c) continue;
    lut.set(c, b * 4);
  }
  return lut;
}

/** CSS color of the ramp at a legend tick. */
export function legendColor(product: Pick<RadarProduct, 'ramp'>, value: number): string {
  const c = rampColorAt(product.ramp, value);
  return c ? `rgb(${c[0]},${c[1]},${c[2]})` : 'transparent';
}

export interface ProductLegendRow {
  label: string;
  color: string;
}

/** Legend rows for a product: each registry tick with its ramp color. */
export function productLegendRows(product: Pick<RadarProduct, 'ramp' | 'legend'>): ProductLegendRow[] {
  return product.legend.map((t) => ({ label: t.label, color: legendColor(product, t.value) }));
}

/**
 * Readout formatting that the registry alone doesn't capture. Reflectivity
 * keeps its historical readout ("42.5 dBZ", "No echo"): its half-dBZ codec
 * step needs one decimal, while the registry's `decimals` (0) is for labels.
 */
const READOUT_DECIMALS: Record<ProductId, number> = { [REFLECTIVITY]: 1 };
const NO_DATA_TEXT: Record<ProductId, string> = { [REFLECTIVITY]: 'No echo' };

/** Byte → display value (display units), or null for byte 0. */
export function displayValue(product: RadarProduct, byte: number): number | null {
  const v = decodeByte(product.codec, byte);
  return v == null ? null : v * product.display_scale + product.display_offset;
}

/**
 * Readout text for a sampled byte: "1.25 in" / "None" (byte 0, the frame has
 * the product) / an em dash when nothing is sampled (not loaded, unavailable).
 */
export function formatProductValue(product: RadarProduct | null, byte: number | null): string {
  if (byte == null || !product) return '—';
  const d = displayValue(product, byte);
  if (d == null) return NO_DATA_TEXT[product.id] ?? 'None';
  const decimals = READOUT_DECIMALS[product.id] ?? product.decimals;
  return `${d.toFixed(decimals)} ${product.display_units}`;
}

/** Short chip labels; falls back to the registry label. */
const CHIP_LABELS: Record<ProductId, string> = {
  reflectivity: 'Reflectivity',
  mesh: 'Hail',
  vil: 'VIL',
  echotop18: 'Echo tops',
  rotation60: 'Rotation',
  qpe1h: 'Rain 1h',
};

export function productChipLabel(product: Pick<RadarProduct, 'id' | 'label'>): string {
  return CHIP_LABELS[product.id] ?? product.label;
}

/**
 * Client-side reflectivity entry, used for the readout before the registry
 * has loaded. Matches the backend registry's codec and display fields.
 */
export const REFLECTIVITY_FALLBACK: RadarProduct = {
  id: REFLECTIVITY,
  label: 'Reflectivity',
  description: 'Composite reflectivity',
  units: 'dBZ',
  display_units: 'dBZ',
  display_scale: 1,
  display_offset: 0,
  decimals: 0,
  codec: { offset: -29.5, scale: 0.5 },
  interpolate: 'advect',
  ramp: [],
  legend: [],
  ramp_source: '',
};

/** Note shown when the selected product has nothing in view for the frame. */
const EMPTY_TEXT: Record<ProductId, string> = {
  mesh: 'No hail detected in view',
  vil: 'No VIL in view',
  echotop18: 'No echo tops in view',
  rotation60: 'No rotation tracks in view',
  qpe1h: 'No rain accumulation in view',
};

export function productEmptyText(product: Pick<RadarProduct, 'id' | 'label'>): string {
  return EMPTY_TEXT[product.id] ?? `No ${product.label.toLowerCase()} in view`;
}
