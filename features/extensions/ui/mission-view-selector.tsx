import { useEffect, useRef, type ComponentRef } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Text } from '@/shared/ui/text';
import { withAlpha } from '@/shared/ui/theme/color';
import { usePalette } from '@/shared/ui/theme/use-palette';

const RAIL_INSET = 16;

export function MissionViewSelector({ plugins, selected, onSelect }: {
  plugins: { id: string; label: string }[];
  selected?: string;
  onSelect: (id?: string) => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const rail = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<Record<string, number>>({});
  useEffect(() => {
    const offset = offsets.current[selected ?? ''];
    if (offset !== undefined) rail.current?.scrollTo?.({ x: Math.max(0, offset - RAIL_INSET), animated: false });
  }, [selected, plugins.length]);

  if (!plugins.length) return null;

  return <ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false} testID="mission-view-selector"
    className="grow-0" contentContainerStyle={{ gap: 6, paddingHorizontal: RAIL_INSET }}>
    {[{ id: '', label: t('chat:mission.overview') }, ...plugins].map(({ id, label }) => {
      const active = id === (selected ?? '');
      return <Pressable key={id} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }}
        className="min-h-target min-w-target justify-center rounded-full active:opacity-70 web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring"
        onLayout={({ nativeEvent }) => {
          offsets.current[id] = nativeEvent.layout.x;
          if (active && nativeEvent.layout.x > RAIL_INSET) {
            rail.current?.scrollTo?.({ x: nativeEvent.layout.x - RAIL_INSET, animated: false });
          }
        }}
        onPress={() => onSelect(id || undefined)}>
        <View className="relative max-w-44 items-center justify-center px-3 py-1" style={{ minHeight: 30 }}>
          {active ? <View pointerEvents="none" className="absolute inset-0"
            style={{ borderRadius: 15, backgroundColor: withAlpha(palette.tint, 0.14) }} /> : null}
          <Text variant="label" numberOfLines={1} style={{ color: active ? palette.tint : palette.muted }}>{label}</Text>
        </View>
      </Pressable>;
    })}
  </ScrollView>;
}
