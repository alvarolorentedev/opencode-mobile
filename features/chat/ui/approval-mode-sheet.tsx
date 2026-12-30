import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { PreparedUnattendedChange, UnattendedChangeAction, UnattendedSessionState } from '@/features/sessions/index';
import type { Session, SessionPermissionRule } from '@/shared/protocol/opencode/types';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { getAutoApproveIcon } from './chat-view-utils';

type Props = {
  testID?: string;
  autoApprove: boolean;
  hasSession: boolean;
  unattendedState?: UnattendedSessionState;
  unattendedAvailable: boolean;
  unavailableReason?: 'unsupported' | 'offline';
  onClose: () => void;
  onSetAutoApprove: (enabled: boolean) => void;
  onPrepareUnattended: (action: UnattendedChangeAction) => Promise<PreparedUnattendedChange>;
  onApplyUnattended: (prepared: PreparedUnattendedChange) => Promise<Session>;
};

function RuleList({ rules }: { rules: readonly SessionPermissionRule[] }) {
  const { t } = useTranslation();
  if (rules.length === 0) {
    return <Text variant="description" className="text-muted-foreground">{t('chat:composer.unattended.noRules')}</Text>;
  }
  return <View className="gap-1">{rules.map((rule, index) => (
    <Text key={`${index}:${rule.action}:${rule.resource}:${rule.effect}`} variant="description">
      {rule.action} · {rule.resource} → {t(`chat:composer.unattended.effect.${rule.effect}`)}
    </Text>
  ))}</View>;
}

export function ApprovalModeSheet({
  testID, autoApprove, hasSession, unattendedState, unattendedAvailable, unavailableReason, onClose,
  onSetAutoApprove, onPrepareUnattended, onApplyUnattended,
}: Props) {
  const { t } = useTranslation();
  const palette = usePalette();
  const [prepared, setPrepared] = useState<PreparedUnattendedChange>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const unattended = unattendedState ?? { active: false, modified: false };

  async function prepare(action: UnattendedChangeAction) {
    setBusy(true);
    setError(undefined);
    try {
      setPrepared(await onPrepareUnattended(action));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!prepared) return;
    setBusy(true);
    setError(undefined);
    try {
      await onApplyUnattended(prepared);
      onClose();
    } catch (reason) {
      setPrepared(undefined);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (!busy) onClose();
  }

  const title = prepared
    ? t(`chat:composer.unattended.${prepared.action === 'activate' ? 'activateTitle' : prepared.action === 'disable' ? 'disableTitle' : 'restoreTitle'}`)
    : t('chat:composer.approvals');

  return <OverlaySheet visible variant="actions" fitContent testID={testID} title={title} onClose={close} dismissible={!busy}>
    {prepared ? <View testID="unattended-confirmation" className="gap-4">
      {prepared.action === 'activate' ? <>
        <Text variant="description">{t('chat:composer.unattended.activateRules')}</Text>
        <RuleList rules={prepared.currentPermissions} />
        <Text variant="description">{t('chat:composer.unattended.activateReplacement')}</Text>
        <RuleList rules={prepared.nextPermissions} />
        <Text className="text-muted-foreground">{t('chat:composer.unattended.activateConsequences')}</Text>
      </> : <>
        <Text variant="description">{t('chat:composer.unattended.currentRules')}</Text>
        <RuleList rules={prepared.currentPermissions} />
        <Text variant="description">{prepared.restoresSavedRules
          ? t('chat:composer.unattended.restoreReplacement')
          : t('chat:composer.unattended.clearReplacement')}</Text>
        <RuleList rules={prepared.nextPermissions} />
      </>}
      {error ? <Text accessibilityRole="alert" className="text-destructive">{error}</Text> : null}
      <View className="flex-row justify-end gap-2">
        <Button testID="unattended-confirmation-cancel" disabled={busy} variant="ghost" onPress={() => { setPrepared(undefined); setError(undefined); }}><Text>{t('common:actions.cancel')}</Text></Button>
        <Button testID="unattended-confirmation-submit" disabled={busy} onPress={() => void confirm()}>
          {busy ? <Spinner size="small" /> : <Text>{t(`chat:composer.unattended.${prepared.action === 'activate' ? 'confirmActivate' : 'confirmReplace'}`)}</Text>}
        </Button>
      </View>
    </View> : <View className="gap-3">
      <View accessibilityRole="radiogroup">
        {[false, true].map((enabled) => <ListRow key={String(enabled)} disabled={busy}
          title={t(enabled ? 'chat:composer.autoApproveEnabled' : 'chat:composer.manualApproval')}
          description={t(enabled ? 'chat:composer.autoApproveDescription' : 'chat:composer.manualApprovalDescription')}
          accessibilityRole="radio" accessibilityState={{ checked: autoApprove === enabled }} aria-checked={autoApprove === enabled}
          left={({ color }) => <Icon name={getAutoApproveIcon(enabled)} size={22} color={enabled ? palette.warning : color} />}
          right={() => autoApprove === enabled ? <Icon name="check" size={20} color={palette.text} /> : null}
          onPress={() => {
            onClose();
            if (autoApprove !== enabled) onSetAutoApprove(enabled);
          }} />)}
      </View>
      {hasSession ? <View className="gap-1 border-t border-border pt-3">
        {unattendedAvailable ? <>
          {unattended.active ? <ListRow disabled={busy} testID="unattended-session-control"
            title={t('chat:composer.unattended.title')} description={t(unattended.baseline ? 'chat:composer.unattended.activeRestorable' : 'chat:composer.unattended.activeNoRestore')}
            accessibilityRole="button" left={({ color }) => <Icon name="alert-outline" size={22} color={palette.warning} />}
            right={({ color }) => busy ? <Spinner size="small" /> : <Icon name="check" size={20} color={color} />}
            onPress={() => void prepare('disable')} /> : <>
            {unattended.modified ? <>
              <Text variant="description" className="px-3">{t('chat:composer.unattended.modified')}</Text>
              <ListRow disabled={busy} testID="unattended-restore-control"
                title={t('chat:composer.unattended.restorePrevious')} description={t('chat:composer.unattended.restorePreviousDescription')}
                accessibilityRole="button" onPress={() => void prepare('restore')} />
              <ListRow disabled={busy} testID="unattended-session-control"
                title={t('chat:composer.unattended.title')} description={t('chat:composer.unattended.description')}
                accessibilityRole="button" left={({ color }) => <Icon name="alert-outline" size={22} color={color} />}
                onPress={() => void prepare('activate')} />
            </> : <ListRow disabled={busy} testID="unattended-session-control"
              title={t('chat:composer.unattended.title')} description={t('chat:composer.unattended.description')}
              accessibilityRole="button" left={({ color }) => <Icon name="alert-outline" size={22} color={color} />}
              right={() => busy ? <Spinner size="small" /> : <Icon name="chevron-right" size={20} color={palette.muted} />}
              onPress={() => void prepare('activate')} />}
          </>}
          <Text variant="description" className="px-3 text-muted-foreground">{t('chat:composer.unattended.deviceNote')}</Text>
        </> : <ListRow disabled title={t('chat:composer.unattended.title')}
          description={t(unavailableReason === 'offline' ? 'chat:composer.unattended.offline' : 'chat:composer.unattended.unavailable')}
          left={({ color }) => <Icon name="alert-outline" size={22} color={color} />} />}
      </View> : null}
      {error ? <Text accessibilityRole="alert" className="px-3 text-destructive">{error}</Text> : null}
    </View>}
  </OverlaySheet>;
}
