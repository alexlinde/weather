import { Text } from 'react-native';
import type { CurrentObservation } from '@weather-cloud/shared';
import type { SavedLocation } from '../locations.store';
import { formatSourceLine } from '../locations.utils';

interface Props {
  location: SavedLocation;
  current: CurrentObservation;
  /** Injectable clock for tests. */
  now?: number;
  testID?: string;
}

export function LocationSourceLine({ location, current, now, testID }: Props) {
  return (
    <Text className="text-text-muted font-mono text-xs px-4 pt-2" testID={testID}>
      {formatSourceLine(location, current, now ?? Date.now())}
    </Text>
  );
}
