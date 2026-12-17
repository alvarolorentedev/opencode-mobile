import { Tabs, usePathname, useRouter } from 'expo-router';
import { BottomTabBar } from 'expo-router/js-tabs';
import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UpdateBanner } from '@/features/updates/index';
import { useUpdates } from '@/features/updates/context';
import { useWorkspaces } from '@/runtime/workspace';
import { Icon } from '@/shared/ui/icon';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { WorkspaceUtilitiesSheet, type WorkspaceUtility } from '@/runtime/shell/workspace-utilities-sheet';

type TabBarProps = ComponentProps<typeof BottomTabBar>;

function WorkspaceTabBar({ state, emitter, navigateToTab }: TabBarProps) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const updates = useUpdates();
  const count = useWorkspaces().mission.counts.attention;
  const [moreOpen, setMoreOpen] = useState(false);
  const [lastPrimary, setLastPrimary] = useState<'index' | 'mission-control'>('index');
  const primary = pathname === '/' || pathname.startsWith('/session/') ? 'index'
    : pathname.startsWith('/mission-control') ? 'mission-control' : undefined;
  const selected = primary ?? lastPrimary;
  const destinations = [
    { name: 'index', label: t('common:tabs.chat'), icon: 'message-outline' },
    { name: 'mission-control', label: t('chat:mission.title'), icon: 'radar' },
  ] as const;
  const openUtility = (name: WorkspaceUtility) => {
    setMoreOpen(false);
    if (primary) setLastPrimary(primary);
    if (pathname === `/${name}`) return;
    const route = state.routes.find((entry) => entry.name === name);
    if (!route) return;
    if (['/terminal', '/projects', '/settings'].includes(pathname)) router.replace(`/${name}`);
    else navigateToTab(route.key);
  };
  return <View style={{ backgroundColor: palette.tabBackground }}>
    <UpdateBanner notice={updates.notice} onUpdate={() => { void updates.update(); }} onLater={updates.later} />
    <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', height: 48 + insets.bottom, paddingBottom: insets.bottom }}>
      {destinations.map(({ name, label, icon }) => {
        const active = selected === name;
        return <Pressable key={name} testID={name === 'index' ? 'chat-tab' : 'mission-tab'} accessibilityRole="tab"
          accessibilityState={{ selected: active }} aria-selected={active} accessibilityLabel={label}
          accessibilityHint={name === 'mission-control' && count ? t('chat:mission.badge', { count }) : undefined}
          onPress={() => {
            const route = state.routes.find((entry) => entry.name === name);
            if (!route) return;
            const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!event.defaultPrevented && pathname !== (name === 'index' ? '/' : '/mission-control')) navigateToTab(route.key);
          }} style={{ width: 56, height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ borderRadius: 999, overflow: 'hidden', width: 36, height: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? palette.surfaceAlt : 'transparent' }}>
            <Icon name={icon} size={20} color={active ? palette.tint : palette.muted} />
            {name === 'mission-control' && count > 0 ? <View style={{ position: 'absolute', right: 3, top: 0, width: 7, height: 7, borderRadius: 4, backgroundColor: palette.warning }} /> : null}
          </View>
        </Pressable>;
      })}
      <Pressable testID="more-tab" accessibilityRole="button" accessibilityLabel={t('common:tabs.more')}
        accessibilityState={{ expanded: moreOpen }} onPress={() => setMoreOpen(true)}
        style={{ width: 56, height: 48, alignItems: 'center', justifyContent: 'center' }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ width: 20, height: 20, flexDirection: 'row', flexWrap: 'wrap', gap: 3, alignContent: 'center', justifyContent: 'center' }}>
          {[0, 1, 2, 3].map((dot) => <View key={dot} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: moreOpen ? palette.text : palette.muted }} />)}
        </View>
      </Pressable>
    </View>
    <WorkspaceUtilitiesSheet visible={moreOpen} onClose={() => setMoreOpen(false)} onSelect={openUtility} />
  </View>;
}

export default function TabLayout() {
  return <Tabs backBehavior="history" tabBar={(props) => <WorkspaceTabBar {...props} />} screenOptions={{ headerShown: false, tabBarHideOnKeyboard: false }}>
    <Tabs.Screen name="index" />
    <Tabs.Screen name="mission-control" />
    <Tabs.Screen name="terminal" />
    <Tabs.Screen name="projects" />
    <Tabs.Screen name="settings" />
  </Tabs>;
}
