import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { ScreenHeader, HeaderTitle } from '@/shared/ui/screen-header';

export function MoreHub() {
  const { t } = useTranslation();
  const router = useRouter();
  return <View className="flex-1 bg-background">
    <ScreenHeader>
      <HeaderTitle title={t('common:tabs.more')} />
      <Button variant="ghost" size="icon" accessibilityLabel={t('common:tabs.settings')} onPress={() => router.push('/(tabs)/settings')}>
        <Icon name="cog-outline" size={24} />
      </Button>
    </ScreenHeader>
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8 }}>
      <ListRow title={t('common:tabs.terminal')} left={() => <Icon name="console" size={24} />}
        right={({ color }) => <Icon name="chevron-right" color={color} />} onPress={() => router.push('/(tabs)/terminal')} />
      <View className="h-px bg-border" />
      <ListRow title={t('common:tabs.projects')} left={() => <Icon name="folder-outline" size={24} />}
        right={({ color }) => <Icon name="chevron-right" color={color} />} onPress={() => router.push('/(tabs)/projects')} />
    </ScrollView>
  </View>;
}
