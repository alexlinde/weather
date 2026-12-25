import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { typeScale, useTheme } from '../theme/theme';
import { APP_MARK, CARD, captionHeight, coveredWindow, type Caption } from './shareCaption.utils';
import type { CaptureStrip, ViewHandle } from './shareContext';

export interface ShareCardProps {
  /** Capture of the module (local file). */
  uri: string;
  width: number;
  height: number;
  caption: Caption;
  header?: CaptureStrip;
  footer?: CaptureStrip;
  /** See `CaptureHold.cover`. */
  cover?: boolean;
  overlay?: ReactNode;
  /** The picture, the header and the footer are drawn. */
  onReady: () => void;
  onError: () => void;
}

/**
 * The final image as a view, laid out far off screen while it is
 * captured (optional header, module capture + overlay, optional footer, caption, on the page color). Never visible, out of
 * the layout flow and of the accessibility tree. Text does not scale: it is part
 * of a picture. `px-4`: the dashboard's own margin (14 pt on native, 16 on web).
 */
export function ShareCard({ uri, width, height, caption, header, footer, cover = false, overlay, onReady, onError, ref }: ShareCardProps & { ref?: Ref<ViewHandle> }) {
  const { colors } = useTheme();
  const [loaded, setLoaded] = useState(false);
  const [headerReady, setHeaderReady] = useState(!header);
  const [footerReady, setFooterReady] = useState(!footer);
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    if (loaded && headerReady && footerReady) ready.current();
  }, [loaded, headerReady, footerReady]);
  const [label, labelLine] = typeScale.label;
  const [small, smallLine] = typeScale.caption;
  const smallText = { fontSize: small, lineHeight: smallLine };
  // Whole points: a fractional card height would leave a transparent last row.
  const shown = cover ? coveredWindow(height, { header: header?.height, footer: footer?.height }, caption) : { top: 0, height: Math.ceil(height) };
  const cardHeight = CARD.padTop + (header?.height ?? 0) + shown.height + (footer?.height ?? 0) + captionHeight(caption);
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
      <View style={[styles.window, { height: shown.height }]} testID="share-card-window">
        <Image
          source={{ uri }}
          style={{ width, height, marginTop: -shown.top }}
          fadeDuration={0}
          onLoad={() => setLoaded(true)}
          onError={onError}
          testID="share-card-image"
        />
        {overlay}
      </View>
      {footer ? <View style={{ height: footer.height }}>{footer.render(() => setFooterReady(true))}</View> : null}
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
  window: { overflow: 'hidden' },
  row: { flexDirection: 'row', gap: 12 },
  place: { flex: 1 },
});
