import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { ApprovalMode } from '@/features/sessions/index';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { getApprovalModeIcon } from './chat-view-utils';

type Props = {
  testID?: string;
  mode: ApprovalMode;
  unattendedAvailable: boolean;
  onClose: () => void;
  onChangeMode: (mode: ApprovalMode) => Promise<void>;
};

const OPTIONS: readonly { mode: ApprovalMode; title: string; description: string }[] = [
  { mode: 'manual', title: 'chat:composer.manualApproval', description: 'chat:composer.manualApprovalDescription' },
  { mode: 'auto', title: 'chat:composer.autoApproveEnabled', description: 'chat:composer.autoApproveDescription' },
  { mode: 'unattended', title: 'chat:composer.unattended.title', description: 'chat:composer.unattended.description' },
];

export function ApprovalModeSheet({ testID, mode, unattendedAvailable, onClose, onChangeMode }: Props) {
  const { t } = useTranslation();
  const palette = usePalette();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function select(next: ApprovalMode) {
    if (busy) return;
    if (next === mode) {
      onClose();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await onChangeMode(next);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('chat:view.couldNotUpdateAutoApprove'));
    } finally {
      setBusy(false);
    }
  }

  return <OverlaySheet visible variant="actions" fitContent testID={testID} title={t('chat:composer.approvals')} onClose={() => { if (!busy) onClose(); }} dismissible={!busy}>
    <View className="gap-2">
      <View accessibilityRole="radiogroup">
        {OPTIONS.map((option) => {
          const selected = option.mode === mode;
          const disabled = busy || (option.mode === 'unattended' && !unattendedAvailable && !selected);
          return <ListRow key={option.mode} testID={`approval-mode-${option.mode}`} disabled={disabled}
            title={t(option.title)}
            description={t(option.description)}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled }}
            aria-checked={selected}
            left={({ color }) => <Icon name={getApprovalModeIcon(option.mode)} size={22} color={option.mode === 'manual' ? color : palette.warning} />}
            right={() => selected ? <Icon name="check" size={20} color={palette.text} /> : null}
            onPress={() => void select(option.mode)} />;
        })}
      </View>
      {error ? <Text accessibilityRole="alert" className="px-3 text-destructive">{error}</Text> : null}
    </View>
  </OverlaySheet>;
}
