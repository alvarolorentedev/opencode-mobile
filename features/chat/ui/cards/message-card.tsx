import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Badge } from '@/shared/ui/badge';
import { withAlpha } from '@/shared/ui/theme/color';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, StyleSheet, View } from 'react-native';

import { AttachmentStrip } from '@/features/sharing/index';
import { MarkdownText } from '@/features/chat/ui/chat-markdown';
import { QuoteStrip } from '@/features/chat/ui/quote-strip';
import { usePalette } from '@/shared/ui/theme/use-palette';
import type { Palette } from '@/shared/ui/theme/theme';
import { formatMessageTime, type TranscriptEntry } from '@/shared/presentation/format';
import { summarizeTranscriptDetails } from '@/shared/presentation/transcript';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { ListRow } from '@/shared/ui/list-row';

type TranscriptMessageProps = {
  paletteOverride?: Palette;
  readOnly?: boolean;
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
  paletteOverride,
  readOnly = false,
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
  const defaultPalette = usePalette();
  const palette = paletteOverride ?? defaultPalette;
  const [actionFor, setActionFor] = useState<string>();
  const actionsOpen = actionFor === entry.id;
  const isUser = entry.role === 'user';
  const codePalette = palette.code;
  const tokenColor = palette.tint;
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
  const textColor = isUser && !flat ? palette.onBubbleUser : palette.text;
  const metaColor = palette.muted;
  const accentColor = palette.tint;
  const action = (label: string, icon: string, run: () => void, testID?: string) =>
    <ListRow key={label} testID={testID} title={label} left={({ color }) => <Icon name={icon} color={color} />}
      onPress={() => { setActionFor(undefined); run(); }} />;

  return (
    <View className={cn(stylesClasses.messageRow, (flat) ? stylesClasses.messageRowFlat : isUser && stylesClasses.messageRowUser)}>
      <View onTouchEnd={Keyboard.dismiss} className={cn(stylesClasses.messageTouchable)} style={!flat && isUser ? { alignSelf: 'flex-end', maxWidth: '88%' } : undefined}>
        <Text accessible style={styles.accessibleAuthor}>{t(isUser ? 'chat:cards.you' : 'chat:cards.opencode')}</Text>
        <View testID={`transcript-message-${entry.id}`} className={cn(stylesClasses.messageBubble)} style={[flat ? styles.messageFlat : isUser ? styles.messageBubbleUser : styles.messageBubbleAssistant, flat
              ? null
              : { backgroundColor: isUser ? palette.bubbleUser : 'transparent', borderWidth: 0 },
              readOnly && isUser && !flat ? { paddingRight: 14 } : null,
              copied && !flat ? styles.messageBubbleCopied : null]}>{entry.quotes?.length ? <QuoteStrip quotes={entry.quotes} testID={`message-quotes-${entry.id}`} /> : null}{attachments.length > 0 ? <AttachmentStrip attachments={attachments} /> : null}{entry.text ? (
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
          ) : null}<View className={cn(stylesClasses.messageMetaRight)} style={isUser && !flat ? styles.userActions : undefined}>
              {!isUser && modelLabel ? <Text style={{ color: metaColor, flex: 1 }} variant="label">{modelLabel}</Text> : null}
              {copied ? (
                <View className={cn(stylesClasses.copiedPill)} style={[{ backgroundColor: flat ? withAlpha(palette.tint, 0x18 / 255) : isUser ? withAlpha(palette.onBubbleUser, 0x20 / 255) : withAlpha(palette.tint, 0x18 / 255) }]}>
                  <MaterialCommunityIcons name="check" size={12} color={textColor} />
                  <Text style={{ color: accentColor }} variant="label">{t('chat:cards.copied')}</Text>
                </View>
              ) : null}
              {!readOnly ? <Button testID={`message-actions-${entry.id}`} accessibilityLabel={t('chat:sessionMore.more')} onPress={() => setActionFor(entry.id)}
                variant="ghost" size="icon" style={{ minWidth: 36, minHeight: 32, padding: 4 }} hitSlop={6}>
                <Icon name="dots-horizontal" size={18} color={palette.muted} />
              </Button> : null}
            </View>
            {!readOnly && actionsOpen ? <OverlaySheet variant="actions" fitContent visible title={t('chat:sessionMore.more')}
              subtitle={formatMessageTime(entry.createdAt)} onClose={() => setActionFor(undefined)}>
              {action(t('common:actions.copy'), 'content-copy', () => onCopy(entry))}
              {onQuote && entry.text.trim() ? action(t('chat:quotes.quote'), 'format-quote-close', () => onQuote(entry), `quote-message-${entry.id}`) : null}
              {canSpeak ? action(t(speaking ? 'chat:cards.stopReadAloud' : 'chat:cards.readAloud'), 'volume-high', () => onToggleSpeak(entry)) : null}
              {onFork ? action(t('chat:cards.fork'), 'source-fork', () => onFork(entry)) : null}
              {onRevert ? action(t('chat:cards.revert'), 'undo-variant', () => onRevert(entry)) : null}
            </OverlaySheet> : null}
          </View>
      </View>
    </View>
  );
}

// Re-render only when entry identity or visible state changes.
// Review actions also depend on the current session's parent-message mapping.
function areTranscriptMessagePropsEqual(prev: TranscriptMessageProps, next: TranscriptMessageProps) {
  return (
    prev.paletteOverride === next.paletteOverride &&
    prev.readOnly === next.readOnly &&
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
  accessibleAuthor: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' },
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
  messageBubbleUser: { borderRadius: 20, borderBottomEndRadius: 12, borderWidth: 0, paddingLeft: 14, paddingRight: 38, paddingVertical: 10 },
  userActions: { position: 'absolute', right: 2, bottom: 2 },
  messageBubbleAssistant: { borderWidth: 0, paddingHorizontal: 0, marginEnd: '4%' },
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
