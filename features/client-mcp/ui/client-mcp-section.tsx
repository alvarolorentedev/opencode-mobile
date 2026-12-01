import type { ClientMcpSettings } from '@/shared/contracts/client-mcp';
import type { ClientMcpStatus } from '@/features/client-mcp/model/client-mcp';
import { SettingSwitchRow, type Palette } from '@/shared/ui/settings/setting-rows';
import { Text } from '@/shared/ui/text';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

export function ClientMcpSection({ settings, status, onChange, palette }: {
  settings: ClientMcpSettings;
  status: ClientMcpStatus;
  onChange: (settings: ClientMcpSettings) => void;
  palette: Palette;
}) {
  const { t } = useTranslation();
  const toggle = (key: keyof ClientMcpSettings['capabilities'], value: boolean) => onChange({
    ...settings,
    capabilities: { ...settings.capabilities, [key]: value },
  });
  return <View className="gap-3.5 pb-2">
    <Text variant="description" className="text-muted-foreground">{t('settings:clientMcp.description')}</Text>
    <Text accessibilityRole="text" accessibilityLiveRegion="polite" variant="description">{t(`settings:clientMcp.status.${status}`)}</Text>
    <SettingSwitchRow palette={palette} title={t('settings:clientMcp.enabled.title')} description={t('settings:clientMcp.enabled.description')}
      value={settings.enabled} onValueChange={(enabled) => onChange({ ...settings, enabled })} />
    <SettingSwitchRow palette={palette} title={t('settings:clientMcp.screenshot.title')} description={t('settings:clientMcp.screenshot.description')}
      disabled={!settings.enabled} value={settings.capabilities.screenshot} onValueChange={(value) => toggle('screenshot', value)} />
    <SettingSwitchRow palette={palette} title={t('settings:clientMcp.speak.title')} description={t('settings:clientMcp.speak.description')}
      disabled={!settings.enabled} value={settings.capabilities.speak} onValueChange={(value) => toggle('speak', value)} />
    <SettingSwitchRow palette={palette} title={t('settings:clientMcp.notify.title')} description={t('settings:clientMcp.notify.description')}
      disabled={!settings.enabled} value={settings.capabilities.notify} onValueChange={(value) => toggle('notify', value)} />
  </View>;
}
