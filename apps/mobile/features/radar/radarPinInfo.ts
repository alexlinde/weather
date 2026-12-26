/** What the pin card says about its point, read from the frame being shown. */
import { alertColor, formatUntil, warningDetails, warningsAtPoint, type WarningPolygon } from '../alerts/alerts.utils';
import type { SavedLocation } from '../locations/locations.store';
import type { RadarCoverage } from '@weather-cloud/shared';
import { formatDistance, formatHeight, type Units } from '../weather/weather.utils';
import type { LngLat } from './mercator';
import { compassLabel, formatCoord, haversineMi, initialBearingDeg } from './radar.utils';
import type { RadarController } from './RadarController';
import { formatProductValue, REFLECTIVITY, type ProductId, REFLECTIVITY_FALLBACK, type RadarProduct } from './radarProducts.utils';

export interface PinInfo {
  value: string;
  coords: string;
  /** "12.3 mi NE of Home"; null without a located place. */
  distance: string | null;
  /** Where reflectivity or rain / snow has nothing: the layer radar can't see, "Radar can't see the lowest 3,100 ft"; null when it sees nearly all. */
  blind: string | null;
  warnings: { id: string; color: string; title: string; details: string }[];
}

/**
 * Value text for a point in the active product's display units: "42.5 dBZ",
 * "1.25 in", "No echo" / "None" (no data where the frame has the product), or
 * an em dash when nothing is loaded or the frame lacks the product.
 */
export function valueText(
  controller: RadarController,
  products: RadarProduct[] | null | undefined,
  lng: number,
  lat: number,
): string {
  const s = controller.sampleAt(lng, lat);
  if (!s) return formatProductValue(null, null);
  const product =
    products?.find((p) => p.id === s.product) ?? (s.product === REFLECTIVITY ? REFLECTIVITY_FALLBACK : null);
  return formatProductValue(product, s.byte);
}

/** A thinner blind layer is not worth a line. */
const BLIND_NOTE_M = 600;
/** Layers whose empty places read as "nothing is falling here". */
const BLIND_NOTE_PRODUCTS: readonly ProductId[] = [REFLECTIVITY, 'preciptype'];

/** The note about radar's blind layer at a point. */
export function blindNote(coverage: RadarCoverage | null | undefined, units: Units): string | null {
  if (!coverage) return null;
  if (coverage.gap_m === null) return 'No radar covers this spot';
  return coverage.gap_m >= BLIND_NOTE_M ? `Radar can't see the lowest ${formatHeight(coverage.gap_m, units)}` : null;
}

export function pinInfo(
  controller: RadarController,
  products: RadarProduct[] | null | undefined,
  pin: LngLat,
  ctx: {
    units: Units;
    location: SavedLocation | undefined;
    warnings: readonly WarningPolygon[];
    coverage?: RadarCoverage | null;
  },
): PinInfo {
  const { units, location } = ctx;
  let distance: string | null = null;
  if (location?.lat != null && location.lon != null) {
    const miles = haversineMi(location.lat, location.lon, pin.lat, pin.lng);
    const bearing = compassLabel(initialBearingDeg(location.lat, location.lon, pin.lat, pin.lng));
    distance = `${formatDistance(miles, units)} ${bearing} of ${location.name}`;
  }
  const sample = controller.sampleAt(pin.lng, pin.lat);
  const nothingFalls = sample?.byte === 0 && BLIND_NOTE_PRODUCTS.includes(sample.product);
  return {
    value: valueText(controller, products, pin.lng, pin.lat),
    blind: nothingFalls ? blindNote(ctx.coverage, units) : null,
    coords: formatCoord(pin.lat, pin.lng, controller.camera.zoom),
    distance,
    warnings: warningsAtPoint(ctx.warnings, pin.lng, pin.lat).map((w) => {
      const until = formatUntil(w);
      return {
        id: w.id,
        color: alertColor(w.event, w.severity),
        title: until ? `${w.event} · ${until}` : w.event,
        details: warningDetails(w.parameters).join(' · '),
      };
    }),
  };
}
