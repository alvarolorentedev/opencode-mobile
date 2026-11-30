import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Badge } from '@/shared/ui/badge';
import { withAlpha } from '@/shared/ui/theme/color';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, StyleSheet, View } from 'react-native';

import { AttachmentStrip } from '@/features/sharing/index';
import { MarkdownText } from '@/features/chat/ui/chat-markdown';
import { QuoteStrip } from '@/features/chat/ui/quote-strip';
import { getColors } from '@/shared/ui/theme/theme';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { useAppearance } from '@/shared/ui/theme/appearance-context';
import { formatMessageTime, type TranscriptEntry } from '@/shared/presentation/format';
import { summarizeTranscriptDetails } from '@/shared/presentation/transcript';

type TranscriptMessageProps = {
  canSpeak?: boolean;
  copied?: boolean;
  entry: TranscriptEntry;
  flat?: boolean;
  fontSize: number;
  modelLabel?: string;
  onCopy: (entry: TranscriptEntry) => void;
  onQuote?: (entry: TranscriptEntry) => void;
  onFork?: (entry: TranscriptEntry) => void;
  onRevert?: (entry: TranscriptEntry) => void;
  onToggleSpeak: (entry: TranscriptEntry) => void;
  speaking?: boolean;
};

function TranscriptMessageImpl({
  canSpeak = false,
  copied = false,
  entry,
  flat = false,
  fontSize,
  modelLabel,
  onCopy,
  onQuote,
  onFork,
  onRevert,
  onToggleSpeak,
  speaking = false,
}: TranscriptMessageProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { accent } = useAppearance();
  const isUser = entry.role === 'user';
  // Non-flat user bubbles stay dark in both themes, so their code surface must
  // use the selected theme's dark palette. Flat messages follow the active
  // theme's text color.
  const darkPalette = useMemo(() => getColors('dark', accent), [accent]);
  const codePalette = !flat && isUser ? darkPalette.code : palette.code;
  // User bubbles stay dark in both themes, so their token accent uses the dark
  // palette; flat and assistant bubbles follow the active theme.
  const tokenColor = flat ? palette.tint : isUser ? darkPalette.tint : palette.tint;
  const attachments = entry.details.filter((detail) => detail.kind === 'file').map((detail) => ({
    uri: detail.uri || '',
    mime: detail.mime,
    filename: detail.filename || detail.label,
    ...(detail.bytes !== undefined ? { bytes: detail.bytes } : {}),
    ...(detail.width !== undefined ? { width: detail.width } : {}),
    ...(detail.height !== undefined ? { height: detail.height } : {}),
  }));
  // Patches render as activity rows; the bubble keeps only file and retry chips.
  const summaryDetails = entry.details.filter((detail) => detail.kind === 'file' || detail.kind === 'retry');
  const detailSummary = summarizeTranscriptDetails(summaryDetails, { patches: (count) => t('chat:cards.updatedPatches', { count }), files: (count) => t('chat:cards.fileCount', { count }) });
  const textColor = flat ? palette.text : isUser ? palette.onBubbleUser : palette.onBubbleAssistant;
  const metaColor = flat ? palette.muted : isUser ? palette.onBubbleUser : palette.muted;
  const accentColor = flat ? palette.tint : isUser ? palette.onBubbleUser : palette.tint;

  return (
    <View className={cn(stylesClasses.messageRow, (flat) ? stylesClasses.messageRowFlat : isUser && stylesClasses.messageRowUser)}>
      <View onTouchEnd={Keyboard.dismiss} className={cn(stylesClasses.messageTouchable)}>
        <View testID={`transcript-message-${entry.id}`} className={cn(stylesClasses.messageBubble)} style={[flat ? styles.messageFlat : isUser ? styles.messageBubbleUser : styles.messageBubbleAssistant, flat
              ? null
              : {
                  backgroundColor: isUser ? palette.bubbleUser : palette.bubbleAssistant,
                  borderColor: copied ? palette.tint : isUser ? palette.bubbleUser : palette.border,
                }, copied && !flat ? styles.messageBubbleCopied : null]}><View className={cn(stylesClasses.messageMeta)}>
            <Text className={cn(stylesClasses.messageMetaAuthor)} style={{ color: metaColor }} variant="description">{isUser ? t('chat:cards.you') : t('chat:cards.opencode')}</Text>
            <View className={cn(stylesClasses.messageMetaRight)}>
              <Button accessibilityLabel={t('common:actions.copy')} onPress={() => onCopy(entry)} variant="ghost" size="icon" className={cn(stylesClasses.messageActionButton)} ><Icon name={"content-copy"} size={14} color={palette.muted} /></Button>
              {onQuote && entry.text.trim() ? <Button testID={`quote-message-${entry.id}`} accessibilityLabel={t('chat:quotes.quote')} onPress={() => onQuote(entry)} variant="ghost" size="icon" className={cn(stylesClasses.messageActionButton)} ><Icon name={"format-quote-close"} size={14} color={palette.muted} /></Button> : null}
              {copied ? (
                <View className={cn(stylesClasses.copiedPill)} style={[{ backgroundColor: flat ? withAlpha(palette.tint, 0x18 / 255) : isUser ? withAlpha(palette.onBubbleUser, 0x20 / 255) : withAlpha(palette.tint, 0x18 / 255) }]}>
                  <MaterialCommunityIcons name="check" size={12} color={textColor} />
                  <Text style={{ color: accentColor }} variant="label">{t('chat:cards.copied')}</Text>
                </View>
              ) : null}
              {canSpeak ? (
                <Button accessibilityLabel={t(speaking ? 'chat:cards.stopReadAloud' : 'chat:cards.readAloud')} onPress={() => onToggleSpeak(entry)} variant="ghost" size="icon" className={cn(stylesClasses.messageActionButton)} ><Icon name={speaking ? 'stop' : 'volume-high'} size={14} color={palette.muted} /></Button>
              ) : null}
              {onFork ? <Button accessibilityLabel={t('chat:cards.fork')} onPress={() => onFork(entry)} variant="ghost" size="icon" className={cn(stylesClasses.messageActionButton)} ><Icon name={"source-fork"} size={14} color={palette.muted} /></Button> : null}
              {onRevert ? <Button accessibilityLabel={t('chat:cards.revert')} onPress={() => onRevert(entry)} variant="ghost" size="icon" className={cn(stylesClasses.messageActionButton)} ><Icon name={"undo-variant"} size={14} color={palette.muted} /></Button> : null}
              <Text style={{ color: metaColor, opacity: isUser && !flat ? 0.82 : 1 }} variant="label">{formatMessageTime(entry.createdAt)}</Text>
            </View>
          </View>{entry.quotes?.length ? <QuoteStrip quotes={entry.quotes} testID={`message-quotes-${entry.id}`} /> : null}{attachments.length > 0 ? <AttachmentStrip attachments={attachments} /> : null}{entry.text ? (
            <MarkdownText
              codePalette={codePalette}
              text={entry.text}
              color={textColor}
              fontSize={fontSize}
              mutedColor={flat ? palette.muted : isUser ? palette.onBubbleUser : palette.muted}
              tokenColor={tokenColor}
            />
          ) : null}{entry.error ? <Text className={cn("text-destructive")} variant="description">{entry.error}</Text> : null}{!isUser && detailSummary.length > 0 ? (
            <View className={cn(stylesClasses.summaryRow)}>
              {detailSummary.map((item) => (
                <Badge key={item} accessibilityLabel={item} className={cn(stylesClasses.summaryChip, "bg-background")} variant="secondary"><Text>{item}</Text></Badge>
              ))}
            </View>
          ) : null}{!isUser && modelLabel ? <Text style={{ color: metaColor, opacity: 0.8 }} variant="description">{modelLabel}</Text> : null}</View>
      </View>
    </View>
  );
}

// Re-render only when entry identity or visible state changes.
// Review actions also depend on the current session's parent-message mapping.
function areTranscriptMessagePropsEqual(prev: TranscriptMessageProps, next: TranscriptMessageProps) {
  return (
    prev.entry === next.entry &&
    prev.fontSize === next.fontSize &&
    prev.flat === next.flat &&
    prev.copied === next.copied &&
    prev.speaking === next.speaking &&
    prev.canSpeak === next.canSpeak &&
    prev.modelLabel === next.modelLabel &&
    prev.onCopy === next.onCopy &&
    prev.onQuote === next.onQuote &&
    prev.onFork === next.onFork &&
    prev.onRevert === next.onRevert &&
    prev.onToggleSpeak === next.onToggleSpeak
  );
}

export const TranscriptMessage = memo(TranscriptMessageImpl, areTranscriptMessagePropsEqual);

const styles = StyleSheet.create({
  messageFlat: {
    borderRadius: 0,
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 2,
    gap: 4,
    alignSelf: 'stretch',
    minWidth: 0,
    backgroundColor: 'transparent',
  },
  messageBubbleUser: { borderBottomEndRadius: 10, marginStart: '8%', marginEnd: 8 },
  messageBubbleAssistant: { borderBottomStartRadius: 10, marginEnd: '8%', marginStart: 8 },
  messageBubbleCopied: { shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } }
});

const stylesClasses = {
  "messageRow": "items-start",
  "messageRowFlat": "items-stretch",
  "messageRowUser": "items-end",
  "messageTouchable": "self-stretch rounded-[14px]",
  "messageBubble": "rounded-[14px] border px-2.5 py-2 gap-1.5 self-stretch min-w-0 overflow-hidden",
  "messageMeta": "flex-row justify-between items-center gap-2",
  "messageMetaAuthor": "shrink min-w-0",
  "messageMetaRight": "flex-row flex-wrap justify-end items-center shrink min-w-0 gap-0.5",
  "messageActionButton": "m-0",
  "copiedPill": "flex-row items-center gap-1 rounded-full px-2 py-1",
  "summaryRow": "flex-row flex-wrap gap-2",
  "summaryChip": "self-start"
} as const;
