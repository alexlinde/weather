/**
 * Compact horizontal legend (`components/RadarLegendStrip.tsx`): a color bar
 * made of equal-width blocks plus a few labeled ticks, for the active product
 * in the user's units. Also the metric variants of the inch products (QPE and
 * MESH in mm), used by the legend, the full legend and the readout alike.
 * A categorical product has labeled swatches instead of a scale.
 */
import { getLegendBands } from './colors';
import { isCategorical, productLegendRows, rampColorAt, REFLECTIVITY, type ProductLegendRow, type RadarProduct } from './radarProducts.utils';
import { imperialMeasures, type Units } from '../weather/weather.utils';

export interface LegendStrip {
  /** CSS colors of equal-width blocks, left to right. */
  blocks: string[];
  /** Labeled ticks (fraction of the bar width). */
  ticks: { frac: number; label: string }[];
  units: string;
  /** Categorical product: one per category, replacing the bar and its ticks (both empty). */
  swatches?: ProductLegendRow[];
}

/** Sub-blocks sampled per legend interval (a smooth-looking ramp without a gradient lib). */
const SUBDIVISIONS = 4;

/** Metric display for products whose registry units are inches (physical values are mm). */
const METRIC: Record<string, { decimals: number; ticks: number[] }> = {
  qpe1h: { decimals: 1, ticks: [2.5, 5, 10, 25, 50, 75, 100] },
  mesh: { decimals: 0, ticks: [5, 10, 20, 30, 40, 50, 75] },
};

/**
 * The product as shown in these units: in metric and British, QPE and MESH
 * read in mm (codec values are mm, so display scale 1) with metric legend
 * ticks. Other products and imperial units pass through unchanged.
 */
export function productForUnits(product: RadarProduct, units: Units): RadarProduct;
export function productForUnits(product: RadarProduct | null, units: Units): RadarProduct | null;
export function productForUnits(product: RadarProduct | null, units: Units): RadarProduct | null {
  if (!product || imperialMeasures(units)) return product;
  const m = METRIC[product.id];
  if (!m) return product;
  return {
    ...product,
    display_units: 'mm',
    display_scale: 1,
    display_offset: 0,
    decimals: m.decimals,
    legend: m.ticks.map((v) => ({ value: v, label: String(v) })),
  };
}

/** Reflectivity: the NWS 5-dBZ bands from 5 to ≥ 75, labeled every 10 dBZ. */
function reflectivityStrip(): LegendStrip {
  const bands = getLegendBands(); // 5–10 … 65–75, ≥75
  // 5 dBZ per block: 65–75 spans two blocks.
  const blocks: string[] = [];
  for (const b of bands.slice(0, -1)) {
    blocks.push(b.color);
    if (b.label.startsWith('65')) blocks.push(b.color);
  }
  const lo = 5;
  const hi = 5 + blocks.length * 5; // 75
  const ticks = [10, 20, 30, 40, 50, 60, 70].map((v) => ({ frac: (v - lo) / (hi - lo), label: String(v) }));
  return { blocks, ticks, units: 'dBZ' };
}

/**
 * Legend strip for a product (null / reflectivity: the NWS dBZ bands). Other
 * products: one equal-width interval per registry legend tick (so log-like
 * tick sets such as QPE stay readable), sampled from the ramp, labeled at its
 * left edge. Tick values are in physical units; labels are already display units.
 */
export function legendStrip(product: RadarProduct | null | undefined): LegendStrip {
  if (product && isCategorical(product)) {
    return { blocks: [], ticks: [], units: product.display_units, swatches: productLegendRows(product) };
  }
  if (!product || product.id === REFLECTIVITY || product.legend.length === 0) return reflectivityStrip();
  const ticks = product.legend;
  const n = ticks.length;
  const lastRamp = product.ramp.length ? product.ramp[product.ramp.length - 1].value : ticks[n - 1].value;
  const blocks: string[] = [];
  for (let i = 0; i < n; i++) {
    const v0 = ticks[i].value;
    let v1 = i + 1 < n ? ticks[i + 1].value : Math.max(lastRamp, v0);
    if (!(v1 > v0) && i > 0) v1 = v0 + (v0 - ticks[i - 1].value);
    for (let j = 0; j < SUBDIVISIONS; j++) {
      const v = v0 + ((j + 0.5) / SUBDIVISIONS) * (v1 - v0);
      const c = rampColorAt(product.ramp, v) ?? rampColorAt(product.ramp, v0);
      blocks.push(c ? `rgb(${c[0]},${c[1]},${c[2]})` : 'transparent');
    }
  }
  return {
    blocks,
    ticks: ticks.map((t, i) => ({ frac: i / n, label: t.label })),
    units: product.display_units,
  };
}
