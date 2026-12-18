import { Pressable, Text, View } from 'react-native';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Accessible name of the whole control, e.g. "Appearance". */
  label: string;
  testID?: string;
  /** Full width with equal-width segments (a row of its own under the label). */
  fill?: boolean;
}

/** Small segmented control (radio group); the selected segment uses the accent. */
export function Segmented<T extends string>({ options, value, onChange, label, testID, fill = false }: SegmentedProps<T>) {
  return (
    <View
      className={`flex-row rounded-lg border border-border bg-surface-2 p-0.5 ${fill ? 'self-stretch' : ''}`}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      testID={testID}
    >
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            className={`min-h-[36px] items-center justify-center rounded-md ${fill ? 'flex-1 px-1' : 'px-3'} ${selected ? 'bg-accent' : ''}`}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            accessibilityLabel={o.label}
            testID={testID ? `${testID}-${o.value}` : undefined}
          >
            <Text
              className={`text-center text-label font-medium ${selected ? 'text-on-accent' : 'text-text-2'}`}
              numberOfLines={fill ? 1 : undefined}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
