import { Modal, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { ScreenshotApproval } from '@/features/client-mcp/services/screenshot-approval';
import { Button } from '@/shared/ui/button';
import { Text } from '@/shared/ui/text';

export function ClientMcpApprovalSheet({ approval, statusText, onApprove, onReject }: {
  approval?: ScreenshotApproval;
  statusText: string;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t } = useTranslation();
  return <Modal transparent visible={Boolean(approval)} animationType="none" statusBarTranslucent onRequestClose={onReject}>
    <View className="flex-1 justify-end bg-black/50 p-4">
      <View className="gap-3 rounded-sheet bg-surface p-5">
        <Text variant="title">{t('settings:clientMcp.approval.title')}</Text>
        <Text variant="description" className="text-muted-foreground">{t('settings:clientMcp.approval.description', { title: approval?.sessionTitle ?? '' })}</Text>
        <Text variant="label" className="text-muted-foreground">{statusText}</Text>
        <View className="flex-row justify-end gap-3">
          <Button variant="outline" onPress={onReject}><Text>{t('settings:clientMcp.approval.reject')}</Text></Button>
          <Button onPress={onApprove}><Text>{t('settings:clientMcp.approval.approve')}</Text></Button>
        </View>
      </View>
    </View>
  </Modal>;
}
