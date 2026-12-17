import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';

import { useConnectionLifecycles } from '@/features/connections/context';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useWorkspaces } from '@/runtime/workspace';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { TextField } from '@/shared/ui/text-field';

function hostname(url: string) {
  try { return new URL(url).host; } catch { return ''; }
}

// Selection is scoped to the caller. Disconnected profiles remain visible
// so users can identify them and open connection management.
export function ServerPicker({ visible, value, onSelect, onClose, compact = false }: {
  visible: boolean; value?: string; onSelect: (id: string) => void; onClose: () => void; compact?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { height } = useWindowDimensions();
  const { connections } = useWorkspaces();
  const lifecycles = useConnectionLifecycles();
  const [query, setQuery] = useState('');
  const rows = useMemo(() => connections.map((entry) => ({
    id: entry.id, name: entry.name, host: hostname(entry.settings.serverUrl),
    status: lifecycles.get(entry.id)?.connection.status ?? 'idle',
    enabled: entry.enabled,
  })).filter((entry) => `${entry.name} ${entry.host}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),
  [connections, lifecycles, query]);
  function close() { setQuery(''); onClose(); }
  return <OverlaySheet visible={visible} fullScreen={!compact} fitContent={compact} variant={compact ? 'actions' : 'default'}
    title={t('common:servers.server')} onClose={close} testID="server-picker" scrollable={false}>
    <TextField label={t(compact ? 'chat:newChat.searchServers' : 'common:servers.server')} value={query} onChangeText={setQuery} autoCapitalize="none" autoCorrect={false} />
    <ScrollView className={compact ? undefined : 'flex-1'} style={compact ? { maxHeight: height * 0.45, flexGrow: 0 } : undefined} keyboardShouldPersistTaps="handled">
      {rows.map((entry) => {
        const available = entry.enabled && entry.status === 'connected';
        return <View key={entry.id} className="border-b border-border">
          <ListRow title={entry.name} description={[entry.host, t(`common:servers.status.${entry.status}`)].filter(Boolean).join(' · ')}
            accessibilityRole="radio" accessibilityState={{ checked: value === entry.id, disabled: !available }}
            disabled={!available} onPress={() => { setQuery(''); onSelect(entry.id); onClose(); }}
            right={({ color }) => compact ? value === entry.id ? <Icon name="check" color={color} /> : null
              : <Icon name={value === entry.id ? 'radiobox-marked' : 'radiobox-blank'} color={color} />} />
        </View>;
      })}
      {!rows.length ? <Text className="text-muted-foreground">{t('project:picker.empty')}</Text> : null}
    </ScrollView>
    {!compact || !connections.some(({ id, enabled }) => enabled && lifecycles.get(id)?.connection.status === 'connected') ? <Button variant="outline" onPress={() => { close(); router.push('/(tabs)/settings'); }}>
      <Icon name="cog-outline" /><Text>{t('common:actions.openSettings')}</Text>
    </Button> : null}
  </OverlaySheet>;
}
