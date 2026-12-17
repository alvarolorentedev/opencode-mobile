import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { TranscriptMessage, NoticeCard } from '@/features/chat/ui/chat-cards';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import type { Palette } from '@/shared/ui/theme/theme';
import type { TranscriptRow } from '@/shared/presentation/transcript';

const noop = () => undefined;
const EDGE = 20;
const TAIL_THRESHOLD = 24;

function Fade({ color, bottom }: { color: string; bottom?: boolean }) {
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={{ position: 'absolute', left: 0, right: 0, [bottom ? 'bottom' : 'top']: 0, height: EDGE }}>
    <Svg width="100%" height="100%">
      <Defs><LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
        <Stop offset="0" stopColor={color} stopOpacity={bottom ? 0 : 1} />
        <Stop offset="1" stopColor={color} stopOpacity={bottom ? 1 : 0} />
      </LinearGradient></Defs>
      <Rect width="100%" height="100%" fill="url(#fade)" />
    </Svg>
  </View>;
}

export function VoiceTranscriptWindow({ rows, palette }: { rows: Extract<TranscriptRow, { type: 'message' }>[]; palette: Palette }) {
  const { t } = useTranslation();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const following = useRef(true);
  const contentHeight = useRef(0);
  const viewportHeight = useRef(0);
  const offset = useRef(0);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const updateEdges = useCallback(() => {
    const top = offset.current > 1;
    const bottom = contentHeight.current - viewportHeight.current - offset.current > TAIL_THRESHOLD;
    setEdges((current) => current.top === top && current.bottom === bottom ? current : { top, bottom });
  }, []);
  const toLatest = useCallback(() => {
    following.current = true;
    scroll.current?.scrollToEnd({ animated: false });
  }, []);
  useEffect(() => {
    if (following.current) {
      const frame = requestAnimationFrame(toLatest);
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [rows, toLatest]);
  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = Math.max(0, nativeEvent.contentOffset.y);
    contentHeight.current = nativeEvent.contentSize.height;
    viewportHeight.current = nativeEvent.layoutMeasurement.height;
    following.current = contentHeight.current - viewportHeight.current - offset.current <= TAIL_THRESHOLD;
    updateEdges();
  };

  if (!rows.length) return <View style={{ height: 144 }} />;
  return <View style={{ gap: 8 }}>
    <View style={{ height: 144 }}>
      <ScrollView ref={scroll} onScroll={onScroll} scrollEventThrottle={16}
        onLayout={({ nativeEvent }) => { viewportHeight.current = nativeEvent.layout.height; updateEdges(); }}
        onContentSizeChange={(_, height) => {
          contentHeight.current = height;
          if (following.current) toLatest();
          updateEdges();
        }}
        showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: EDGE }}>
        {rows.map((row) => {
          if (row.entry.noticeKind === 'plugin') return <NoticeCard key={row.key} entry={row.entry} fontSize={15} flat readOnly paletteOverride={palette} onCopy={noop} />;
          return <TranscriptMessage key={row.key} entry={row.entry} fontSize={15} readOnly paletteOverride={palette} onCopy={noop} onToggleSpeak={noop} />;
        })}
      </ScrollView>
      {edges.top ? <Fade color={palette.background} /> : null}
      {edges.bottom ? <Fade color={palette.background} bottom /> : null}
    </View>
    {edges.bottom ? <Button variant="secondary" onPress={toLatest} className="self-center">
      <Icon name="arrow-down" size={18} color={palette.tint} />
      <Text style={{ color: palette.tint }}>{t('chat:overlay.latest')}</Text>
    </Button> : null}
  </View>;
}
