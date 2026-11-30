import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Badge } from '@/shared/ui/badge';
import { Icon } from '@/shared/ui/icon';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { ListRow } from '@/shared/ui/list-row';
import { OverlaySheet } from '@/shared/ui/overlay-sheet';
import { withAlpha } from '@/shared/ui/theme/color';
import Constants from 'expo-constants';
import { Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Platform, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';

import { Colors } from '@/shared/ui/theme/theme';

import { AttachmentStrip, ImageAnnotationEditor } from '@/features/sharing/index';
import { AgentPicker } from '@/features/chat/ui/agent-picker';
import { ChatPromptInput } from '@/features/chat/ui/chat-prompt-input';
import { ComposerSuggestions } from '@/features/chat/ui/composer-suggestions';
import { QuoteStrip } from '@/features/chat/ui/quote-strip';
import type { ComposerSuggestion, ComposerSuggestionGroup } from '@/features/chat/ui/composer-suggestion-types';
import { ATTACHMENT_SOURCE_LABEL, attachmentSources, type AttachmentSource } from '@/features/chat/model/attachment-source';
import { ModelPicker , getModelVariantLabel } from '@/features/ai/index';
import { styles, stylesClasses } from '@/features/chat/ui/chat-view-styles';
import { getAutoApproveIcon } from '@/features/chat/ui/chat-view-utils';
import type { AgentOption, ModelOption } from '@/shared/contracts/model-options';
import type { ChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { Command } from '@/shared/protocol/opencode/types';

type Palette = typeof Colors.light;

type Attachment = { uri: string; mime?: string; filename?: string };

type ChatComposerProps = {
  attachments: Attachment[];
  availableAgents: AgentOption[];
  chatPreferences: ChatPreferences;
  composerOrigin: import('@/features/chat/ui/use-chat-draft').ComposerOrigin;
  onReplaceAttachment: (origin: import('@/features/chat/ui/use-chat-draft').ComposerOrigin, previousUri: string, next: Attachment) => void;
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'error';
  conversation: { active: boolean; confirmation?: import('@/features/voice/index').ConversationConfirmationState; isListening: boolean; phase: string; readbackPhase: 'idle' | 'waiting' | 'speaking'; statusLabel?: string; wakePhrase: string; wakePhraseRequired: boolean };
  draft: string;
  quotes: import('@/shared/protocol/opencode/prompt-inbox').PromptQuote[];
  onRemoveQuote: (id: string) => void;
  workspaceMismatch?: boolean;
  isSpeechInputAvailable: boolean;
  isSpeechInputListening: boolean;
  isSpeechInputStarting: boolean;
  isStoppingSession: boolean;
  isUpdatingAutoApprove: boolean;
  autoApproveAvailable?: boolean;
  onAttach: (source?: AttachmentSource, anchor?: number) => void;
  onAgentSelect: (agent: string) => void;
  onDraftChange: (value: string) => void;
  onRemoveAttachment: (index: number) => void;
  onSend: () => void;
  onToggleAutoApprove: () => Promise<boolean>;
  onToggleRecording: () => void;
  onToggleConversationMode: () => void;
  palette: Palette;
  selectedAgentLabel: string;
  selectedAgent?: string;
  agentsLoading: boolean;
  showSendAction: boolean;
  selectedVariant?: string;
  selectedModelId?: string;
  selectedModelFallbackLabel?: string;
  onModelSelect: (model: ModelOption, variant?: string) => void;
  autoRoutingEnabled: boolean;
  autoRoutingAvailable: boolean;
  onAutoRoutingChange: (enabled: boolean) => void;
  currentSessionId?: string;
  visibleModels: ModelOption[];
  commands: Command[];
  isV2: boolean;
  suggestions: ComposerSuggestionGroup[];
  suggestionsActive: boolean;
  suggestionsSearching: boolean;
  suggestionsError?: string;
  onSuggestionSelect: (suggestion: ComposerSuggestion) => void;
  onSelectionChange: (selection: { start: number; end: number }) => void;
  shellMode: boolean;
  focusRequest: number;
};

export function ChatComposer({
  attachments,
  availableAgents,
  chatPreferences,
  composerOrigin,
  onReplaceAttachment,
  connectionStatus,
  conversation,
  currentSessionId,
  commands,
  draft,
  quotes,
  onRemoveQuote,
  workspaceMismatch = false,
  isSpeechInputAvailable,
  isSpeechInputListening,
  isSpeechInputStarting,
  isStoppingSession,
  isUpdatingAutoApprove,
  autoApproveAvailable = true,
  onAttach,
  onDraftChange,
  onRemoveAttachment,
  onSend,
  onToggleAutoApprove,
  onToggleRecording,
  onToggleConversationMode,
  palette,
  selectedAgentLabel,
  selectedAgent,
  agentsLoading,
  showSendAction,
  selectedVariant,
  selectedModelId,
  selectedModelFallbackLabel,
  onModelSelect,
  autoRoutingEnabled,
  autoRoutingAvailable,
  onAutoRoutingChange,
  visibleModels,
  onAgentSelect,
  isV2,
  suggestions,
  suggestionsActive,
  suggestionsSearching,
  suggestionsError,
  onSuggestionSelect,
  onSelectionChange,
  shellMode,
  focusRequest,
}: ChatComposerProps) {
  const { t } = useTranslation();
  const { fontScale } = useWindowDimensions();
  // Keep the compact composer floor while iOS sizes the multiline input.
  const minInputHeight = 40;
  const maxInputHeight = 90;
  const hasComposerContent = Boolean(draft.trim()) || attachments.length > 0;
  const primaryAction = !showSendAction ? 'stop' : hasComposerContent ? 'send' : 'voice';
  // Conversation mode runs locally without the OS recognizer in on-device mode.
  const voiceActionAvailable = conversation.active || isSpeechInputAvailable || chatPreferences.voiceWakeMode === 'local';
  const primaryDisabled = primaryAction === 'stop'
    ? !currentSessionId || isStoppingSession
    : primaryAction === 'send'
      ? connectionStatus !== 'connected' || isSpeechInputListening || workspaceMismatch
      : connectionStatus !== 'connected' || !voiceActionAvailable;
  const autoRoutingActive = autoRoutingEnabled && autoRoutingAvailable;
  const selectedModel = visibleModels.find((model) => model.id === selectedModelId);
  const reasoningLabel = !autoRoutingActive && selectedModel?.variants.length ? getModelVariantLabel(selectedVariant, t) : undefined;

  // Android/web size the input from content-size events. iOS lets the native
  // multiline input grow and scroll at the cap instead of measuring a hidden
  // copy, which lagged a layout pass behind the text on device.
  const [inputHeight, setInputHeight] = useState(minInputHeight);
  const [agentPickerVisible, setAgentPickerVisible] = useState(false);
  const [attachmentSourcesVisible, setAttachmentSourcesVisible] = useState(false);
  // The attachment identity is captured with the editor: the array may change
  // behind the modal, and the original file must not be replaced by index.
  const [annotating, setAnnotating] = useState<{ attachment: (typeof attachments)[number]; origin: typeof composerOrigin }>();
  const attachmentSourceOptions = attachmentSources({ platform: Platform.OS, foss: Constants.expoConfig?.extra?.foss === true });
  // Android has no action sheet primitive; the house sheet lists the same
  // sources. iOS keeps its platform sheet, and web has only the file picker.
  const openAttachmentSources = (event: GestureResponderEvent) => {
    Keyboard.dismiss();
    if (Platform.OS !== 'android') onAttach(undefined, event.nativeEvent.target);
    else setAttachmentSourcesVisible(true);
  };
  const displayedInputHeight = draft ? Math.min(maxInputHeight, Math.max(minInputHeight, inputHeight)) : minInputHeight;
  // iOS sizes the multiline input itself, but it can keep the last tall frame
  // after the draft is cleared (send, delete-all), so the empty state pins the
  // floor height with an explicit height instead of min/max bounds.
  const inputSizingStyle = Platform.OS === 'ios'
    ? draft ? { minHeight: minInputHeight, maxHeight: maxInputHeight } : { height: minInputHeight }
    : { height: displayedInputHeight };
  function updateInputHeight(height: number) {
    const nextHeight = Math.min(maxInputHeight, Math.max(minInputHeight, Math.ceil(height)));
    setInputHeight((current) => (current === nextHeight ? current : nextHeight));
  }

  const modelPicker = (
    <ModelPicker
      compact
      reasoningLabel={reasoningLabel}
      selectedVariant={selectedVariant}
      fallbackLabel={selectedModelFallbackLabel}
      disabled={visibleModels.length === 0 || !isV2}
      models={visibleModels}
      onSelect={onModelSelect}
      recentModelIds={chatPreferences.recentModelIds}
      selectedModelId={selectedModelId}
      autoRoutingEnabled={autoRoutingActive}
      autoRoutingAvailable={autoRoutingAvailable}
      onAutoRoutingChange={autoRoutingAvailable ? onAutoRoutingChange : undefined}
    />
  );

  return (
    <View className={cn(stylesClasses.composer, "bg-background")}>{conversation.active ? (
        <View className={cn(stylesClasses.conversationBanner)} style={[{ backgroundColor: withAlpha(palette.tint, 0x10 / 255), borderColor: withAlpha(palette.tint, 0x28 / 255) }]}>
          <View className={cn(stylesClasses.conversationBannerHeader)}>
            <Text className={cn("text-foreground")} variant="description">{t('chat:composer.conversationMode')}</Text>
            <Badge  variant="secondary"><Icon name={conversation.phase === 'speaking' ? 'volume-high' : 'microphone'} size={18} /><Text>{conversation.phase === 'confirming' ? t('chat:composer.confirming') : conversation.statusLabel || t('common:labels.active')}</Text></Badge>
          </View>
          <Text className={cn("text-muted-foreground")} variant="label">{conversation.readbackPhase === 'speaking'
              ? t('chat:composer.readingReply')
              : conversation.confirmation?.active
                ? t('chat:composer.confirmHint')
                : conversation.wakePhraseRequired
                  ? t('chat:composer.conversationHint', { phrase: conversation.wakePhrase })
                  : t('chat:composer.noWakeHint')}</Text>
        </View>
      ) : null}{quotes.length > 0 ? <QuoteStrip quotes={quotes} onRemove={onRemoveQuote} testID="composer-quotes" /> : null}{attachments.length > 0 ? <AttachmentStrip attachments={attachments} onRemove={onRemoveAttachment} onAnnotate={Platform.OS === 'web' ? undefined : (index) => {
        const target = attachments[index];
        if (target) setAnnotating({ attachment: target, origin: composerOrigin });
      }} /> : null}{isV2 && suggestionsActive ? (
        <ComposerSuggestions
          error={suggestionsError}
          groups={suggestions}
          searching={suggestionsSearching}
          onSelect={onSuggestionSelect}
        />
      ) : null}{!isV2 && draft.startsWith('/') && !draft.includes(' ') && commands.length > 0 ? (
        <View className={cn(stylesClasses.attachmentRow)}>
          {commands.filter((command) => command.name.startsWith(draft.slice(1))).slice(0, 6).map((command) => (
            <Button key={command.name} onPress={() => {
                onDraftChange(`/${command.name} `);
              }} variant="secondary" size="sm"><Text>/{command.name}</Text></Button>
          ))}
        </View>
      ) : null}{isV2 && shellMode ? (
        <View testID="chat-shell-banner" className={cn(stylesClasses.shellBanner)} style={[{ backgroundColor: withAlpha(palette.tint, 0x10 / 255), borderColor: withAlpha(palette.tint, 0x28 / 255) }]}>
          <Text className={cn("text-foreground")} variant="description">{t('chat:composer.shellCommand')}</Text>
          <Text className={cn("text-muted-foreground")} variant="label">{t('chat:composer.shellHint')}</Text>
        </View>
      ) : null}{isSpeechInputListening || conversation.isListening ? (
        <View className={cn(stylesClasses.voiceStatusRow)}>
          <Badge className={cn(stylesClasses.voiceStatusChip)} style={[{ backgroundColor: withAlpha(palette.tint, 0x14 / 255) }]} variant="secondary"><Icon name={"microphone"} size={18} /><Text>{conversation.active ? t('chat:composer.conversationActive') : t('chat:composer.listening')}</Text></Badge>
        </View>
      ) : null}<View testID="chat-composer-card" className={cn(stylesClasses.composerCard, "bg-surface-alt")}>
        <ChatPromptInput
          editable={!isSpeechInputListening}
          focusRequest={focusRequest}
          onChangeText={onDraftChange}
          onContentSizeChange={Platform.OS === 'ios' ? undefined : updateInputHeight}
          onSelectionChange={onSelectionChange}
          placeholder={t('chat:composer.placeholder')}
          placeholderTextColor={palette.muted}
          scrollEnabled={Platform.OS === 'ios' ? true : displayedInputHeight >= maxInputHeight}
          style={[[
            styles.composerTextArea,
            inputSizingStyle,
            { color: palette.text },
          ], Platform.OS === 'ios' ? [styles.inputContentCompact, inputSizingStyle] : styles.inputContentCompact]}
          tint={palette.tint}
          value={draft}
        />
        {fontScale > 1.3 ? <View>{modelPicker}</View> : null}
        <View className={cn(stylesClasses.composerToolbar)}>
          <Button testID="chat-attach-button" accessibilityLabel={t('chat:composer.attachFiles')} onPress={openAttachmentSources} variant="ghost" size="icon" className={cn(stylesClasses.composerActionButton, "bg-transparent")} ><Icon name={"plus"} size={24} color={palette.text} /></Button>
          {autoApproveAvailable ? (
            <Button testID="chat-approve-button" accessibilityLabel={`${t('chat:composer.approvals')}: ${chatPreferences.autoApprove ? t('chat:composer.autoApproveEnabled') : t('chat:composer.askPermission')}`} accessibilityState={{ checked: chatPreferences.autoApprove }} disabled={isUpdatingAutoApprove} onPress={() => { void onToggleAutoApprove(); }} variant="ghost" size="icon" className={cn(stylesClasses.composerActionButton, "bg-transparent")} >{isUpdatingAutoApprove ? <Spinner size="small" /> : <Icon name={getAutoApproveIcon(chatPreferences.autoApprove)} size={22} color={palette.text} />}</Button>
          ) : null}
          <Button testID="chat-agent-button" accessibilityLabel={`${t('chat:composer.agent')}: ${selectedAgentLabel}`} onPress={() => { Keyboard.dismiss(); setAgentPickerVisible(true); }} variant="ghost" size="icon" className={cn(stylesClasses.composerActionButton, "bg-transparent")} ><Icon name={selectedAgent === 'build' ? 'hammer-wrench' : selectedAgent === 'plan' ? 'clipboard-text-outline' : 'robot-outline'} size={22} color={palette.text} /></Button>
          <View className={cn(stylesClasses.composerModelSummary)}>
            {fontScale <= 1.3 ? modelPicker : null}
          </View>
          <Button testID="chat-secondary-button" accessibilityLabel={t(isSpeechInputListening ? 'chat:composer.stopDictation' : 'chat:composer.startDictation')} accessibilityState={{ busy: isSpeechInputStarting }} disabled={conversation.active || isSpeechInputStarting || connectionStatus !== 'connected' || (!isSpeechInputListening && !isSpeechInputAvailable)} onPress={onToggleRecording} variant="ghost" size="icon" className={cn(stylesClasses.composerActionButton, "bg-transparent")} >{isSpeechInputStarting ? <Spinner size="small" /> : <Icon name={isSpeechInputListening ? 'microphone-off' : 'microphone-outline'} size={24} color={palette.muted} />}</Button>
          <Button testID="chat-primary-button" accessibilityLabel={t(primaryAction === 'voice' ? (conversation.active ? 'chat:header.stopConversationMode' : 'chat:header.startConversationMode') : primaryAction === 'send' ? (shellMode ? 'chat:composer.runShell' : 'chat:composer.sendTask') : 'chat:composer.stopTask')} disabled={primaryDisabled} onPress={primaryAction === 'voice' ? onToggleConversationMode : onSend} variant="default" size="icon" className={cn(stylesClasses.composerPrimaryButton, "bg-foreground")} >{primaryAction === 'stop' && isStoppingSession ? <Spinner size="small" /> : <Icon name={primaryAction === 'voice' ? 'waveform' : primaryAction === 'send' ? (shellMode ? 'console-line' : 'arrow-up') : 'stop'} size={22} color={palette.surfaceAlt} />}</Button>
        </View>
      </View>
      <AgentPicker
        agents={availableAgents}
        onClose={() => setAgentPickerVisible(false)}
        onSelect={(mode) => {
          setAgentPickerVisible(false);
          onAgentSelect(mode);
        }}
        selectedValue={selectedAgent}
        loading={agentsLoading}
        visible={agentPickerVisible}
      />
      <OverlaySheet
        fitContent
        scrollable={false}
        testID="attachment-source-sheet"
        title={t('chat:composer.attachFiles')}
        visible={attachmentSourcesVisible}
        onClose={() => setAttachmentSourcesVisible(false)}
      >
        <View className={cn("gap-2")}>
          {attachmentSourceOptions.map((source) => (
            <ListRow
              key={source}
              testID={`attachment-source-${source}`}
              title={t(ATTACHMENT_SOURCE_LABEL[source])}
              onPress={() => {
                setAttachmentSourcesVisible(false);
                onAttach(source);
              }}
            />
          ))}
        </View>
      </OverlaySheet>
      {annotating ? (
        <Suspense fallback={null}>
          <ImageAnnotationEditor
            key={annotating.attachment.uri}
            attachment={annotating.attachment}
            onCancel={() => setAnnotating(undefined)}
            onSaved={(annotation) => {
              onReplaceAttachment(annotating.origin, annotating.attachment.uri, annotation);
              setAnnotating(undefined);
            }}
          />
        </Suspense>
      ) : null}
    </View>
  );
}
