import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { readAppVersionInfo } from '../appVersion';
import { environmentLine, updateLine, versionLine } from '../appVersion.utils';

/** Web Settings footer: "Wx 1.3.0 · d9e3b57" (plus the running update line on native, unused there: iOS has its own form). */
export function VersionFooter() {
  const info = useMemo(readAppVersionInfo, []);
  const update = updateLine(info);
  const env = environmentLine(info);
  return (
    <View className="mx-4 mt-1 items-center gap-0.5" testID="settings-version-footer">
      <Text selectable className="text-caption text-text-3" testID="settings-version">
        {versionLine(info)}
      </Text>
      {update ? (
        <Text selectable className="text-caption text-text-3" testID="settings-update-info">
          {update}
        </Text>
      ) : null}
      {env ? (
        <Text selectable className="text-caption text-text-3" testID="settings-environment">
          {env}
        </Text>
      ) : null}
    </View>
  );
}
