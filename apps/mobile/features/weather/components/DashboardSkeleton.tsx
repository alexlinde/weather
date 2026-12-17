import { View } from 'react-native';
import { useDenseFontScale } from '../../../shared/theme/fontScale';
import { OBS_ROW_HEIGHT, STRIP_VALUE_HEIGHT, TEMP_ROW_HEIGHT } from './HeroModule';
import { TODAY_ROW_HEIGHT } from './TodayBlock';

/** Strip column widths, as in the hero. */
const STRIP_WIDTHS = [64, 64, 96, 66] as const;

function Bar({ width, height }: { width: number; height: number }) {
  return <View className="rounded bg-surface-2" style={{ width, height }} />;
}

/**
 * Static placeholders for the hero and today block at their real heights (no shimmer, no loop), shown while
 * nothing has loaded, so the content lands where the placeholders were.
 */
export function DashboardSkeleton({ testID }: { testID?: string }) {
  const k = useDenseFontScale();
  return (
    <View accessible accessibilityLabel="Loading weather" testID={testID}>
      {/* Hero: temperature block + observation column, then the strip. */}
      <View className="mt-1 px-4">
        <View className="flex-row" style={{ height: TEMP_ROW_HEIGHT * k }}>
          <View className="w-[128px] pt-2">
            <Bar width={96} height={48} />
          </View>
          <View className="flex-1 justify-between">
            <View style={{ rowGap: OBS_ROW_HEIGHT * k - 12 }}>
              <Bar width={120} height={12} />
              <Bar width={96} height={12} />
            </View>
            <Bar width={140} height={10} />
          </View>
        </View>
        <View className="mt-1 flex-row">
          {STRIP_WIDTHS.map((w, i) => (
            <View key={i} style={{ minWidth: w }}>
              <View className="justify-center" style={{ height: 16 }}>
                <Bar width={32} height={10} />
              </View>
              <View className="justify-center" style={{ height: STRIP_VALUE_HEIGHT * k }}>
                <Bar width={44} height={14} />
              </View>
            </View>
          ))}
        </View>
      </View>
      {/* Today: hairline, two forecast rows, the nowcast line. */}
      <View className="px-4">
        <View className="my-2 h-px bg-border" />
        {[0, 1].map((i) => (
          <View
            key={i}
            className={`flex-row items-center ${i > 0 ? 'mt-[2px]' : ''}`}
            style={{ height: TODAY_ROW_HEIGHT * k, columnGap: 16 }}
          >
            <Bar width={40} height={12} />
            <Bar width={40} height={12} />
            <Bar width={140} height={12} />
          </View>
        ))}
        <View className="mt-2 justify-center" style={{ height: 18 }}>
          <Bar width={180} height={12} />
        </View>
      </View>
    </View>
  );
}
