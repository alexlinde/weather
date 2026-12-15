import type { SavedLocation } from '../locations.store';
import type { LocationPermission } from '../currentLocation.store';
import { formatCoords } from '../locations.utils';

/** Shared by the web (React Native rows) and iOS (SwiftUI `List`) saved-locations lists. */
export interface SavedLocationsListProps {
  locations: SavedLocation[];
  selectedId: string;
  /** Device location permission, for the current location's subtitle. */
  locationPermission?: LocationPermission;
  /** Select a location (the screen then closes the sheet). */
  onSelect: (id: string) => void;
  /** Delete a location. Never offered for the built-ins (home, current location). */
  onDelete: (id: string) => void;
  /** Rename a location; false when rejected (empty name). Never offered for the current location. */
  onRename: (id: string, name: string) => boolean;
  /** Switch the sheet to location search. */
  onAdd: () => void;
}

/** Delete is offered for added locations only. */
export function canDelete(location: SavedLocation): boolean {
  return !location.isHome && !location.isCurrent;
}

/** Rename is offered for every location but the current one. */
export function canRename(location: SavedLocation): boolean {
  return !location.isCurrent;
}

/**
 * Second line of a saved row: home's station (or "Nearest station" when automatic);
 * the current location's place, or its state ("Location access off", "Allow location
 * access", "Locating…"); else the place context.
 */
export function savedLocationSubtitle(location: SavedLocation, permission: LocationPermission = 'unknown'): string | null {
  if (location.isHome) return location.stationId ? `Your station · ${location.stationId}` : 'Nearest station';
  if (location.isCurrent) {
    if (permission === 'denied') return 'Location access off';
    if (location.lat === null || location.lon === null) {
      return permission === 'undetermined' ? 'Allow location access' : 'Locating…';
    }
    return location.context ?? formatCoords(location.lat, location.lon);
  }
  return location.context;
}
