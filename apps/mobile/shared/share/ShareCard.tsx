import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { typeScale, useTheme } from '../theme/theme';
import { APP_MARK, CARD, captionHeight, type Caption } from './shareCaption.utils';
import type { CaptureHeader, ViewHandle } from './shareContext';

export interface ShareCardProps {
  /** Capture of the module (local file). */
  uri: string;
  width: number;
  height: number;
  caption: Caption;
  header?: CaptureHeader;
  overlay?: ReactNode;
  /** The picture and the header are drawn. */
  onReady: () => void;
  onError: () => void;
}

/**
 * The final image as a view, laid out far off screen while it is
 * captured (optional header, module capture + overlay, caption, on the page color). Never visible, out of
 * the layout flow and of the accessibility tree. Text does not scale: it is part
 * of a picture. `px-4`: the dashboard's own margin (14 pt on native, 16 on web).
 */
export function ShareCard({ uri, width, height, caption, header, overlay, onReady, onError, ref }: ShareCardProps & { ref?: Ref<ViewHandle> }) {
  const { colors } = useTheme();
  const [loaded, setLoaded] = useState(false);
  const [headerReady, setHeaderReady] = useState(!header);
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    if (loaded && headerReady) ready.current();
  }, [loaded, headerReady]);
  const [label, labelLine] = typeScale.label;
  const [small, smallLine] = typeScale.caption;
  const smallText = { fontSize: small, lineHeight: smallLine };
  // Whole points: a fractional card height would leave a transparent last row.
  const cardHeight = CARD.padTop + (header?.height ?? 0) + Math.ceil(height) + captionHeight(caption);
  const placeText = { fontSize: label, lineHeight: labelLine, fontWeight: '600' } as const;
  return (
    <View
      ref={ref}
      collapsable={false}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.card, { width, height: cardHeight, backgroundColor: colors.bg }]}
      testID="share-card"
    >
      {header ? <View style={{ height: header.height }}>{header.render(() => setHeaderReady(true))}</View> : null}
      <View>
        <Image
          source={{ uri }}
          style={{ width, height }}
          fadeDuration={0}
          onLoad={() => setLoaded(true)}
          onError={onError}
          testID="share-card-image"
        />
        {overlay}
      </View>
      <View className="px-4" style={styles.row}>
        <Text allowFontScaling={false} numberOfLines={1} style={[placeText, styles.place, { color: colors['text-1'] }]}>
          {caption.place}
        </Text>
        <Text allowFontScaling={false} style={[placeText, { color: colors['text-2'] }]}>
          {APP_MARK}
        </Text>
      </View>
      <Text allowFontScaling={false} numberOfLines={1} className="px-4" style={[smallText, { color: colors['text-2'] }]}>
        {caption.when}
      </Text>
      {caption.credit ? (
        <Text allowFontScaling={false} numberOfLines={1} className="px-4" style={[smallText, { color: colors['text-3'] }]}>
          {caption.credit}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { position: 'absolute', left: -10000, top: 0, paddingTop: CARD.padTop },
  row: { flexDirection: 'row', gap: 12 },
  place: { flex: 1 },
});
