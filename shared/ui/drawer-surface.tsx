import type { ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion, SlideInLeft, SlideInRight } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { getLanguageDirection } from '@/shared/i18n/languages';
import { ModalSurface } from '@/shared/ui/portal';
import { usePalette } from '@/shared/ui/theme/use-palette';

// A separate native host keeps nested sheets and Back scoped to the drawer.
export function DrawerSurface({ visible, onClose, title, children, testID }: {
  visible: boolean; onClose: () => void; title: string; children: ReactNode; testID?: string;
}) {
  const { t, i18n } = useTranslation();
  const palette = usePalette();
  const { width } = useWindowDimensions();
  const rtl = getLanguageDirection(i18n.resolvedLanguage || i18n.language) === 'rtl';
  return <ModalSurface visible={visible} transparent animationType="none" onRequestClose={onClose} accessibilityLabel={title}>
    <View style={styles.root} testID={testID}>
      <Pressable accessibilityLabel={t('common:actions.closeWithName', { title })} onPress={onClose} style={StyleSheet.absoluteFill}>
        <Animated.View entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(180).reduceMotion(ReduceMotion.System)}
          style={[styles.scrim, { backgroundColor: palette.backdrop }]} />
      </Pressable>
      <Animated.View accessibilityViewIsModal entering={(rtl ? SlideInRight : SlideInLeft).duration(180).reduceMotion(ReduceMotion.System)}
        style={{ width: Math.min(360, Math.max(0, width - 40)), flexGrow: 0, flexShrink: 0, height: '100%', backgroundColor: palette.background }}>
        {children}
      </Animated.View>
    </View>
  </ModalSurface>;
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row' },
  scrim: { flex: 1 },
});
