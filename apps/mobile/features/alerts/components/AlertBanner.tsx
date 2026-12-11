import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { alertColor, formatUntil, type PointAlert } from '../alerts.utils';
import { Icon } from '../../../shared/ui/Icon';
import { POINT_ALERTS_REFRESH_MS, pointKey, usePointAlertsStore } from '../pointAlerts.store';

interface AlertBannerProps {
  lat: number | null | undefined;
  lon: number | null | undefined;
  testID?: string;
}

/** Order: severity first (Extreme > Severe > ...), then server order. */
const SEVERITY_RANK: Readonly<Record<string, number>> = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };

/**
 * Active NWS alerts for the selected location: one card per alert, colored by
 * event, with the headline and end time; tap to expand the description and
 * instruction. Renders nothing when there are no alerts (or no coordinates).
 * Refreshes every 2 min and whenever the point changes.
 */
export function AlertBanner({ lat, lon, testID = 'alert-banner' }: AlertBannerProps) {
  const has = lat != null && lon != null;
  const key = has ? pointKey(lat, lon) : null;
  const entry = usePointAlertsStore((s) => (key ? s.byPoint[key] : undefined));
  const load = usePointAlertsStore((s) => s.load);

  useEffect(() => {
    if (lat == null || lon == null) return;
    void load(lat, lon);
    const id = setInterval(() => void load(lat, lon), POINT_ALERTS_REFRESH_MS);
    return () => clearInterval(id);
    // Keyed on the rounded point: tiny coordinate changes do not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, load]);

  const alerts = entry?.alerts ?? [];
  if (!has || alerts.length === 0) return null;
  const sorted = [...alerts].sort(
    (a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0),
  );

  return (
    <View className="mx-4 mt-3 gap-2" testID={testID}>
      {sorted.map((a, i) => (
        <AlertCard key={a.id} alert={a} testID={`${testID}-item-${i}`} />
      ))}
    </View>
  );
}

function AlertCard({ alert, testID }: { alert: PointAlert; testID: string }) {
  const [expanded, setExpanded] = useState(false);
  // A tapped push notification asks for this alert to be expanded.
  const requested = usePointAlertsStore((s) => s.expandAlertId === alert.id);
  const expandAlert = usePointAlertsStore((s) => s.expandAlert);
  useEffect(() => {
    if (!requested) return;
    setExpanded(true);
    expandAlert(null);
  }, [requested, expandAlert]);
  const color = alertColor(alert.event, alert.severity);
  const until = formatUntil(alert);
  const hasMore = Boolean(alert.description || alert.instruction);

  return (
    <Pressable
      onPress={() => hasMore && setExpanded((v) => !v)}
      className="flex-row overflow-hidden rounded-lg bg-surface"
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={`${alert.event}${until ? `, ${until}` : ''}`}
      testID={testID}
    >
      {/* Event color marks the hazard only; text stays in theme roles for contrast in both modes. */}
      <View style={{ width: 5, backgroundColor: color }} testID={`${testID}-swatch`} />
      <View className="flex-1 px-3 py-2.5">
        <View className="flex-row items-center gap-2">
          <Icon name="alert" size={18} color={color} />
          <Text className="flex-1 text-body font-semibold text-text-1" testID={`${testID}-event`}>
            {alert.event}
          </Text>
          {until && (
            <Text className="text-label text-text-2" style={{ fontVariant: ['tabular-nums'] }} testID={`${testID}-until`}>
              {until}
            </Text>
          )}
        </View>
        {alert.headline ? (
          <Text className="mt-1 text-label text-text-2" testID={`${testID}-headline`}>
            {alert.headline}
          </Text>
        ) : null}
        {expanded && alert.description ? (
          <Text className="mt-2 text-body text-text-1" testID={`${testID}-description`}>
            {alert.description.trim()}
          </Text>
        ) : null}
        {expanded && alert.instruction ? (
          <Text className="mt-2 text-body font-semibold text-text-1" testID={`${testID}-instruction`}>
            {alert.instruction.trim()}
          </Text>
        ) : null}
        {hasMore && (
          <View className="mt-1 flex-row items-center gap-0.5">
            <Text className="text-label font-medium text-accent" testID={`${testID}-toggle`}>
              {expanded ? 'Show less' : 'Show details'}
            </Text>
            <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} role="accent" />
          </View>
        )}
      </View>
    </Pressable>
  );
}
