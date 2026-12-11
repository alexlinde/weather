import { View, Text, FlatList } from 'react-native';
import type { ForecastDay } from '@weather-cloud/shared';
import { getWeatherIcon, UNIT_LABELS, type Units } from '../weather.utils';
import { Icon } from '../../../shared/ui/Icon';
import { SectionHeader } from '../../../shared/ui/SectionHeader';

interface ForecastStripProps {
  forecast: ForecastDay[];
  units: Units;
  testID?: string;
}

interface ForecastCardProps {
  day: ForecastDay;
  units: Units;
  isFirst: boolean;
}

function DayPart({
  icon,
  precip,
  temp,
  tempClass,
  units,
}: {
  icon: number | null;
  precip: number | null;
  temp: number | null;
  tempClass: string;
  units: Units;
}) {
  const glyph = getWeatherIcon(icon);
  return (
    <View className="items-center gap-0.5">
      <View className="h-7 justify-center">{glyph && <Icon name={glyph} size={26} role="text-1" />}</View>
      <Text className={`font-mono text-headline ${tempClass}`}>
        {temp !== null ? `${Math.round(temp)}${UNIT_LABELS[units].temp}` : '—'}
      </Text>
      {precip !== null && <Text className="font-mono text-caption text-precip">{Math.round(precip)}%</Text>}
    </View>
  );
}

function ForecastCard({ day, units, isFirst }: ForecastCardProps) {
  const dayName = isFirst ? 'Today' : day.dayOfWeek.slice(0, 3);
  // Today's day part is null after mid-afternoon (Weather Company behavior).
  const hasDay = day.dayIcon !== null || day.dayPrecipChance !== null;
  return (
    <View
      className="mr-2 items-center gap-2 rounded-lg bg-surface px-2 py-3"
      style={{ width: 84 }}
      testID={`forecast-card-${day.validDate}`}
      accessibilityLabel={[
        dayName,
        day.dayPhrase,
        day.tempHigh !== null ? `high ${Math.round(day.tempHigh)}` : null,
        day.nightPhrase ? `night ${day.nightPhrase}` : null,
        day.tempLow !== null ? `low ${Math.round(day.tempLow)}` : null,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      <Text className="text-label font-medium text-text-2">{dayName}</Text>
      {hasDay && (
        <DayPart icon={day.dayIcon} precip={day.dayPrecipChance} temp={day.tempHigh} tempClass="text-text-1" units={units} />
      )}
      <DayPart icon={day.nightIcon} precip={day.nightPrecipChance} temp={day.tempLow} tempClass="text-text-2" units={units} />
    </View>
  );
}

export function ForecastStrip({ forecast, units, testID }: ForecastStripProps) {
  return (
    <View className="mb-4" testID={testID}>
      <SectionHeader title="5-day forecast" />
      <FlatList
        data={forecast}
        keyExtractor={(item) => item.validDate}
        renderItem={({ item, index }) => <ForecastCard day={item} units={units} isFirst={index === 0} />}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="px-4"
        testID="forecast-list"
      />
    </View>
  );
}
