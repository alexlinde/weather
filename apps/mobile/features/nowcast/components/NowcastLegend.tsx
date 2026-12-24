import { View } from 'react-native';
import type { NowcastResponse } from '@weather-cloud/shared';

import { DenseText } from '../../../shared/ui/DenseText';
import type { Units } from '../../weather/weather.utils';
import { intensityColor, legendBands } from '../nowcast.utils';

/** What the nowcast bars mean: the colors for this forecast's precipitation type, then height, fading and gray marks. */
export function NowcastLegend({ data, units }: { data: NowcastResponse; units: Units }) {
  const bands = legendBands(data.precip_type, units);
  const notes = [
    'Taller bars are stronger, fainter bars less likely.',
    'Gray marks a slight chance.',
    data.horizon_min < 60 ? 'The forecast ends at the dashed line.' : null,
    bands.some((b) => b.rate) ? 'Rates are approximate.' : null,
  ];
  return (
    <View testID="nowcast-legend">
      <View className="flex-row gap-2">
        {bands.map((b) => (
          <View
            key={b.intensity}
            className="flex-1"
            accessible
            accessibilityLabel={[b.label, b.spokenDbz, b.spokenRate].filter(Boolean).join(', ')}
            testID={`nowcast-legend-${b.intensity}`}
          >
            <View className="flex-row items-center">
              <View
                style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: intensityColor(b.intensity, data.precip_type) }}
                testID={`nowcast-legend-${b.intensity}-swatch`}
              />
              <DenseText className="ml-1.5 text-caption text-text-1">{b.label}</DenseText>
            </View>
            <DenseText className="text-caption text-text-2">{b.dbz}</DenseText>
            {b.rate ? <DenseText className="text-caption text-text-2">{b.rate}</DenseText> : null}
          </View>
        ))}
      </View>
      <DenseText className="mt-1 text-caption text-text-3">{notes.filter(Boolean).join(' ')}</DenseText>
    </View>
  );
}
