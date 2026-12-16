import { Tabs, usePathname } from 'expo-router';
import { BottomTabBar } from 'expo-router/js-tabs';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UpdateBanner } from '@/features/updates/index';
import { useUpdates } from '@/features/updates/context';
import { useWorkspaces } from '@/runtime/workspace';
import { Icon } from '@/shared/ui/icon';
import { usePalette } from '@/shared/ui/theme/use-palette';

type TabBarProps = ComponentProps<typeof BottomTabBar>;

function WorkspaceTabBar({ state, emitter, navigateToTab }: TabBarProps) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const updates = useUpdates();
  const count = useWorkspaces().mission.counts.attention;
  const selected = pathname === '/' || pathname.startsWith('/session/') ? 'index'
    : pathname.startsWith('/mission-control') ? 'mission-control' : 'more';
  const destinations = [
    { name: 'index', label: t('common:tabs.chat'), icon: 'message-outline' },
    { name: 'mission-control', label: t('chat:mission.title'), icon: 'radar' },
    { name: 'more', label: t('common:tabs.more'), icon: 'dots-grid' },
  ] as const;
  return <View style={{ backgroundColor: palette.tabBackground }}>
    <UpdateBanner notice={updates.notice} onUpdate={() => { void updates.update(); }} onLater={updates.later} />
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', height: 48 + insets.bottom, paddingBottom: insets.bottom }}>
      {destinations.map(({ name, label, icon }) => {
        const active = selected === name;
        return <Pressable key={name} testID={name === 'index' ? 'chat-tab' : name === 'mission-control' ? 'mission-tab' : 'more-tab'} accessibilityRole="tab" accessibilityState={{ selected: active }} aria-selected={active}
          accessibilityLabel={label} accessibilityHint={name === 'mission-control' && count ? t('chat:mission.badge', { count }) : undefined}
          onPress={() => {
            const route = state.routes.find((entry) => entry.name === name);
            if (!route) return;
            const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!event.defaultPrevented && (!active || pathname !== '/more' && name === 'more')) navigateToTab(route.key);
          }} style={{ width: 56, height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ borderRadius: 20, width: 36, height: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? palette.surfaceAlt : 'transparent' }}>
            {name === 'more' ? <View accessibilityElementsHidden style={{ width: 20, height: 20, flexDirection: 'row', flexWrap: 'wrap', gap: 3, alignContent: 'center', justifyContent: 'center' }}>
              {[0, 1, 2, 3].map((dot) => <View key={dot} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: active ? palette.text : palette.muted }} />)}
            </View> : <Icon name={icon} size={20} color={active ? palette.text : palette.muted} />}
            {name === 'mission-control' && count > 0 ? <View style={{ position: 'absolute', right: 3, top: 0, width: 7, height: 7, borderRadius: 4, backgroundColor: palette.warning }} /> : null}
          </View>
        </Pressable>;
      })}
    </View>
  </View>;
}

export default function TabLayout() {
  return <Tabs backBehavior="history" tabBar={(props) => <WorkspaceTabBar {...props} />} screenOptions={{ headerShown: false, tabBarHideOnKeyboard: false }}>
    <Tabs.Screen name="index" />
    <Tabs.Screen name="mission-control" />
    <Tabs.Screen name="more" />
    <Tabs.Screen name="terminal" />
    <Tabs.Screen name="projects" />
    <Tabs.Screen name="settings" />
  </Tabs>;
}
