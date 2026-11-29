import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Spinner } from '@/shared/ui/spinner';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AttachmentStrip } from '@/features/sharing/index';
import { QuoteStrip } from '@/features/chat/ui/quote-strip';
import type { PendingPrompt } from '@/shared/protocol/opencode/prompt-inbox';
import { usePalette } from '@/shared/ui/theme/use-palette';

type PendingPromptsProps = {
  cancelingId?: string;
  promotingId?: string;
  onCancel: (prompt: PendingPrompt) => void;
  onPromote?: (prompt: PendingPrompt) => void;
  prompts: PendingPrompt[];
};

export function PendingPrompts({ cancelingId, promotingId, onCancel, onPromote = () => undefined, prompts }: PendingPromptsProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  if (!prompts.length) return null;
  const blocking = prompts.findIndex((prompt) => prompt.state === 'uncertain' || prompt.state === 'rejected');
  return (
    <ScrollView testID="pending-prompts" className={cn(stylesClasses.stack)} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      {prompts.map((prompt, index) => {
        const sending = prompt.state === 'sending';
        const canceling = cancelingId === prompt.id;
        const stateLabel = prompt.state === 'queued'
          ? t(blocking >= 0 && index > blocking ? 'chat:pendingPrompts.blocked' : 'chat:pendingPrompts.queued')
          : prompt.state === 'uncertain'
            ? t('chat:pendingPrompts.uncertain')
            : prompt.state === 'rejected'
              ? t('chat:pendingPrompts.rejected')
              : t(sending ? 'chat:pendingPrompts.sending' : 'chat:pendingPrompts.waiting');
        return (
          <View key={prompt.id} testID="pending-prompt" className={cn(stylesClasses.prompt, "bg-surface-alt border-border")}>
            <View className={cn(stylesClasses.promptBody)}>
              <Text className={cn("text-muted-foreground")} variant="label">{stateLabel}{' · '}{t(prompt.delivery === 'queue' ? 'settings:providers.promptDelivery.queue.label' : 'settings:providers.promptDelivery.steer.label')}</Text>
              {prompt.quotes?.length ? <QuoteStrip quotes={prompt.quotes} testID={`pending-quotes-${prompt.id}`} /> : null}
              {prompt.attachments.length ? <AttachmentStrip attachments={prompt.attachments} /> : null}
              {prompt.text ? <Text className={cn("text-foreground")}>{prompt.text}</Text> : null}
              {prompt.error ? <Text className={cn("text-destructive")} variant="label">{prompt.error}</Text> : null}
            </View>
            {prompt.state === 'waiting' && prompt.delivery === 'queue' ? (
              promotingId === prompt.id
                ? <Spinner size={16} color={palette.muted} />
                : <Button testID={`pending-prompt-send-now-${prompt.id}`} accessibilityLabel={t('chat:pendingPrompts.sendNow')} onPress={() => onPromote(prompt)} variant="outline" size="sm"><Text>{t('chat:pendingPrompts.sendNow')}</Text></Button>
            ) : null}
            {canceling ? (
              <Spinner size={16} color={palette.muted} className={cn(stylesClasses.close)} />
            ) : (
              <Button testID={`pending-prompt-cancel-${prompt.id}`} accessibilityLabel={t(prompt.state === 'rejected' || prompt.state === 'uncertain' ? 'chat:pendingPrompts.restore' : 'chat:pendingPrompts.cancel')} onPress={() => onCancel(prompt)} variant="ghost" size="icon" className={cn(stylesClasses.close)} ><Icon name={"close"} size={18} color={palette.muted} /></Button>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 6, paddingHorizontal: 8, paddingVertical: 6 }
});

const stylesClasses = {
  "stack": "max-h-[25%] grow-0 shrink",
  "prompt": "flex-row items-start border rounded-[10px] p-2 gap-1.5",
  "promptBody": "flex-1 gap-1.5",
  "close": "m-0"
} as const;
