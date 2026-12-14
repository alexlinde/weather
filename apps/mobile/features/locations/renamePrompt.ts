import { Alert } from 'react-native';

export type PromptFn = typeof Alert.prompt;

/**
 * Ask for a new location name with the native iOS text prompt, prefilled with the current name.
 * Save hands the text to `rename`; a rejected name (empty after trimming, `renameLocation`'s rule)
 * is ignored and the old name stays.
 */
export function promptRename(
  currentName: string,
  rename: (name: string) => boolean,
  prompt: PromptFn = Alert.prompt,
): void {
  prompt(
    'Rename location',
    undefined,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', isPreferred: true, onPress: (value?: string) => void rename(value ?? '') },
    ],
    'plain-text',
    currentName,
  );
}
