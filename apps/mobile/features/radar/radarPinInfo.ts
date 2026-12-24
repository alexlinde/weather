/** What the pin card says about its point, read from the frame being shown. */
import { alertColor, formatUntil, warningDetails, warningsAtPoint, type WarningPolygon } from '../alerts/alerts.utils';
import type { SavedLocation } from '../locations/locations.store';
import { formatDistance, type Units } from '../weather/weather.utils';
import type { LngLat } from './mercator';
import { compassLabel, formatCoord, haversineMi, initialBearingDeg } from './radar.utils';
import type { RadarController } from './RadarController';
import { formatProductValue, REFLECTIVITY, REFLECTIVITY_FALLBACK, type RadarProduct } from './radarProducts.utils';

export interface PinInfo {
  value: string;
  coords: string;
  /** "12.3 mi NE of Home"; null without a located place. */
  distance: string | null;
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

export function pinInfo(
  controller: RadarController,
  products: RadarProduct[] | null | undefined,
  pin: LngLat,
  ctx: { units: Units; location: SavedLocation | undefined; warnings: readonly WarningPolygon[] },
): PinInfo {
  const { units, location } = ctx;
  let distance: string | null = null;
  if (location?.lat != null && location.lon != null) {
    const miles = haversineMi(location.lat, location.lon, pin.lat, pin.lng);
    const bearing = compassLabel(initialBearingDeg(location.lat, location.lon, pin.lat, pin.lng));
    distance = `${formatDistance(miles, units)} ${bearing} of ${location.name}`;
  }
  return {
    value: valueText(controller, products, pin.lng, pin.lat),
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
