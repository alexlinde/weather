import type { SavedLocation } from '../locations.store';

/** Shared by the web (React Native rows) and iOS (SwiftUI `List`) saved-locations lists. */
export interface SavedLocationsListProps {
  locations: SavedLocation[];
  selectedId: string;
  /** Select a location (the screen then closes the sheet). */
  onSelect: (id: string) => void;
  /** Delete a location. Never offered for home. */
  onDelete: (id: string) => void;
  /** Rename a location; false when rejected (empty name). */
  onRename: (id: string, name: string) => boolean;
  /** Switch the sheet to location search. */
  onAdd: () => void;
}

/** Second line of a saved row: home's station, else the place context. */
export function savedLocationSubtitle(location: SavedLocation): string | null {
  return location.isHome ? `Your station · ${location.stationId ?? ''}` : location.context;
}
