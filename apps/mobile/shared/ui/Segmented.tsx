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
}

/** Small segmented control (radio group); the selected segment uses the accent. */
export function Segmented<T extends string>({ options, value, onChange, label, testID }: SegmentedProps<T>) {
  return (
    <View
      className="flex-row rounded-lg border border-border bg-surface-2 p-0.5"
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
            className={`min-h-[36px] items-center justify-center rounded-md px-3 ${selected ? 'bg-accent' : ''}`}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            accessibilityLabel={o.label}
            testID={testID ? `${testID}-${o.value}` : undefined}
          >
            <Text className={`text-label font-medium ${selected ? 'text-on-accent' : 'text-text-2'}`}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
