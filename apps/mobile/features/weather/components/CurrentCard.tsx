import type { ReactNode } from 'react';
import { View } from 'react-native';

import { SectionHeader } from '../../../shared/ui/SectionHeader';

interface CurrentCardProps {
  /**
   * Desktop, beside the 5-day forecast: with a title, and the card takes the height of the row. A phone has no title:
   * the temperature speaks for itself and the space above the fold goes to the radar.
   */
  fill?: boolean;
  /** Space above on a phone (pt): 8 after the alert rows, 4 straight under the header. */
  topGap?: 4 | 8;
  children: ReactNode;
  testID?: string;
}

const GROW = { flexGrow: 1 } as const;

/** Card of the top module: observations, today / tonight, nowcast. */
export function CurrentCard({ fill = false, topGap = 4, children, testID }: CurrentCardProps) {
  return (
    <View style={fill ? styles.fill : { paddingTop: topGap, paddingBottom: 12 }} testID={testID}>
      {fill ? <SectionHeader title="Current observations" testID="current-title" /> : null}
      <View
        className="mx-4 rounded-lg bg-surface px-3"
        // Tighter above on a phone: the display temperature brings its own space.
        style={fill ? [GROW, { paddingVertical: 12 }] : { paddingTop: 8, paddingBottom: 10 }}
        testID="current-card"
      >
        {children}
      </View>
    </View>
  );
}

const styles = {
  // Same space below as the forecast beside it, so both cards end level.
  fill: { flexGrow: 1, paddingBottom: 16 },
} as const;
