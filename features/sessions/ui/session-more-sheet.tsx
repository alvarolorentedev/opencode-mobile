import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { SessionNotificationPolicy } from '@/shared/preferences/session-notification-policy';

type Props = {
  visible: boolean;
  title: string;
  policy: SessionNotificationPolicy;
  onClose: () => void;
  onPolicy: (policy: SessionNotificationPolicy) => void;
  onMove?: () => void;
};

const OPTIONS: SessionNotificationPolicy[] = ['default', 'all', 'attention', 'muted'];

export function SessionMoreSheet({ visible, title, policy, onClose, onPolicy, onMove }: Props) {
  const { t } = useTranslation();
  return (
    <OverlaySheet visible={visible} title={title} testID="session-more-sheet" scrollable={false} onClose={onClose}>
      <View className={cn("gap-2")}>
        {onMove ? <ListRow testID="session-more-move" title={t('chat:sessionMove.action')} description={t('chat:sessionMove.hint')} onPress={onMove} /> : null}
        <Text variant="title">{t('chat:sessionMore.notifications')}</Text>
        <Text className={cn("text-muted-foreground")} variant="label">{t('chat:sessionMore.notificationsHint')}</Text>
        {OPTIONS.map((option) => (
          <ListRow
            key={option}
            testID={`session-notifications-${option}`}
            title={t(`chat:sessionMore.policies.${option}.title`)}
            description={t(`chat:sessionMore.policies.${option}.description`)}
            onPress={() => onPolicy(option)}
            right={(props) => policy === option ? <Icon {...props} name="check" /> : null}
          />
        ))}
      </View>
    </OverlaySheet>
  );
}
