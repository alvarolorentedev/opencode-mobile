import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Badge } from '@/shared/ui/badge';
import { Icon } from '@/shared/ui/icon';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { ListRow } from '@/shared/ui/list-row';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { withAlpha } from '@/shared/ui/theme/color';
import Constants from 'expo-constants';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Platform, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';

import { Colors } from '@/shared/ui/theme/theme';

import { AttachmentStrip, ImageAnnotationEditor } from '@/features/sharing/index';
import { AgentPicker } from '@/features/chat/ui/agent-picker';
import { ChatPromptInput } from '@/features/chat/ui/chat-prompt-input';
import { ComposerSuggestions } from '@/features/chat/ui/composer-suggestions';
import { ComposerPrimaryAction } from '@/features/chat/ui/composer-primary-action';
import { getAutoApproveIcon } from '@/features/chat/ui/chat-view-utils';
import { QuoteStrip } from '@/features/chat/ui/quote-strip';
import type { ComposerSuggestion, ComposerSuggestionGroup } from '@/features/chat/ui/composer-suggestion-types';
import { ATTACHMENT_SOURCE_LABEL, attachmentSources, type AttachmentSource } from '@/features/chat/model/attachment-source';
import { ModelPicker , getModelVariantLabel } from '@/features/ai/index';
import { styles, stylesClasses } from '@/features/chat/ui/chat-view-styles';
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
  autoApproveAvailable?: boolean;
  onAttach: (source?: AttachmentSource, anchor?: number) => void;
  onAgentSelect: (agent: string) => void;
  onDraftChange: (value: string) => void;
  onRemoveAttachment: (index: number) => void;
  onSend: () => void;
  onSetAutoApprove: (enabled: boolean) => void;
  onToggleRecording: () => void;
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
  autoApproveAvailable = false,
  onAttach,
  onDraftChange,
  onRemoveAttachment,
  onSend,
  onSetAutoApprove,
  onToggleRecording,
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
  const { width, fontScale } = useWindowDimensions();
  const scale = Math.max(1, fontScale);
  const minInputHeight = Math.round(32 * scale);
  const maxInputHeight = Math.round(90 * scale);
  const hasComposerContent = Boolean(draft.trim()) || attachments.length > 0 || quotes.length > 0;
  const primaryAction = !showSendAction ? 'stop' : 'send';
  // Conversation mode runs locally without the OS recognizer in on-device mode.
  const primaryDisabled = primaryAction === 'stop'
    ? !currentSessionId || isStoppingSession
    : connectionStatus !== 'connected' || isSpeechInputListening || workspaceMismatch || !(Boolean(draft.trim()) || attachments.length > 0);
  const autoRoutingActive = autoRoutingEnabled && autoRoutingAvailable;
  const selectedModel = visibleModels.find((model) => model.id === selectedModelId);
  const reasoningLabel = !autoRoutingActive && selectedModel?.variants.length ? getModelVariantLabel(selectedVariant, t) : undefined;
  const modelLabel = autoRoutingActive ? t('chat:modelPicker.autoRouting')
    : selectedModel?.label || selectedModelFallbackLabel || t('chat:modelPicker.selectModel');
  const autoApprove = Boolean(chatPreferences.autoApprove);

  // Android/web size the input from content-size events. iOS lets the native
  // multiline input grow and scroll at the cap instead of measuring a hidden
  // copy, which lagged a layout pass behind the text on device.
  const [inputHeight, setInputHeight] = useState(minInputHeight);
  const [settings, setSettings] = useState<'menu' | 'agent' | 'model' | 'approvals' | undefined>();
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { if (blurTimer.current) clearTimeout(blurTimer.current); }, []);
  useEffect(() => {
    if (Platform.OS === 'web' || !focused || settings) return;
    const subscription = Keyboard.addListener('keyboardDidHide', () => {
      Keyboard.dismiss();
      setFocused(false);
    });
    return () => subscription.remove();
  }, [focused, settings]);
  const expanded = focused || (settings !== undefined && settings !== 'approvals') || hasComposerContent
    || width < (primaryAction === 'stop' ? 380 : 360) || fontScale > 1.3;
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
      hideTrigger
      visible={settings === 'model'}
      onVisibleChange={(visible) => { if (!visible) setSettings('menu'); }}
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
      ) : null}<View testID="chat-composer-card" style={[styles.composerCard, {
        borderColor: focused ? palette.tint : palette.border, backgroundColor: palette.surface,
      }]}>
        {/* The compact toolbar leaves this slot open. Keep the native wrapper
            mounted when expanding so Android does not reparent the focused input. */}
        <View collapsable={false} style={expanded ? styles.composerExpandedInput : {
          position: 'absolute',
          start: 6 + (autoApproveAvailable ? 96 : 48),
          end: 6 + (primaryAction === 'stop' ? 96 : 48),
          top: 4 + (48 - minInputHeight) / 2,
          zIndex: 1,
        }}>
          <ChatPromptInput
            editable={!isSpeechInputListening}
            focusRequest={focusRequest}
            onFocus={() => { if (blurTimer.current) clearTimeout(blurTimer.current); setFocused(true); }}
            onBlur={() => { blurTimer.current = setTimeout(() => setFocused(false), 150); }}
            onChangeText={onDraftChange}
            onContentSizeChange={Platform.OS === 'ios' ? undefined : updateInputHeight}
            onSelectionChange={onSelectionChange}
            placeholder={t('chat:composer.messagePlaceholder')}
            placeholderTextColor={palette.muted}
            scrollEnabled={Platform.OS === 'ios' ? true : displayedInputHeight >= maxInputHeight}
            style={[styles.composerTextArea, inputSizingStyle, {
              color: palette.text,
              paddingTop: draft ? 3 : (minInputHeight - 22 * scale) / 2,
            }]}
            tint={palette.tint}
            value={draft}
          />
        </View>
        <View pointerEvents="box-none" style={styles.composerToolbar}>
          <Button testID="chat-attach-button" accessibilityLabel={t('chat:composer.attachFiles')} onPress={openAttachmentSources}
            style={styles.composerActionTarget} variant="ghost" size="icon"><Icon name="plus" size={22} /></Button>
          {autoApproveAvailable ? <Button testID="chat-composer-approvals"
            accessibilityLabel={`${t('chat:composer.approvals')}: ${t(autoApprove ? 'chat:composer.autoApproveEnabled' : 'chat:composer.askPermission')}`}
            accessibilityState={{ expanded: settings === 'approvals' }} disabled={workspaceMismatch}
            onPress={() => { Keyboard.dismiss(); setFocused(false); setSettings('approvals'); }}
            style={styles.composerActionTarget} variant="ghost" size="icon">
            <Icon name={getAutoApproveIcon(autoApprove)} size={22} color={autoApprove ? palette.warning : palette.text} />
          </Button> : null}
          {expanded ? <Button testID="chat-composer-settings" accessibilityLabel={`${t('chat:composer.settings')}: ${modelLabel}`}
            variant="ghost" className="flex-1 min-w-0 justify-end px-1"
            onPressIn={() => setSettings('menu')} onPress={() => { Keyboard.dismiss(); setSettings('menu'); }}>
            <Text numberOfLines={1} className="min-w-0 shrink text-right">{modelLabel}</Text>
          </Button> : <View pointerEvents="none" style={styles.composerInputSpacer} />}
          <Button testID="chat-secondary-button" accessibilityLabel={t(isSpeechInputListening ? 'chat:composer.stopDictation' : 'chat:composer.startDictation')}
            accessibilityState={{ busy: isSpeechInputStarting }} disabled={conversation.active || isSpeechInputStarting || connectionStatus !== 'connected' || (!isSpeechInputListening && !isSpeechInputAvailable)}
            onPress={onToggleRecording} style={styles.composerActionTarget} variant="ghost" size="icon">
            {isSpeechInputStarting ? <Spinner size="small" /> : <Icon name={isSpeechInputListening ? 'microphone-off' : 'microphone-outline'} size={22} />}
          </Button>
          {expanded || primaryAction === 'stop' ? <ComposerPrimaryAction testID="chat-primary-button"
            action={primaryAction === 'send' && shellMode ? 'shell' : primaryAction}
            disabled={primaryDisabled} stopping={isStoppingSession} onPress={onSend} /> : null}
        </View>
      </View>
      <OverlaySheet variant="actions" fitContent testID="chat-composer-settings-sheet" visible={settings === 'menu'} title={t('chat:composer.settings')} onClose={() => setSettings(undefined)}>
        <ListRow testID="chat-composer-agent" title={t('chat:composer.agent')} left={({ color }) => <Icon name="robot-outline" color={color} />}
          right={() => <ComposerSettingValue value={selectedAgentLabel} />} onPress={() => setSettings('agent')} />
        <ListRow testID="chat-composer-model" title={t('chat:composer.model')}
          right={() => <ComposerSettingValue value={!autoRoutingActive && selectedModel?.providerLabel ? `${modelLabel} · ${selectedModel.providerLabel}` : modelLabel} />}
          disabled={!isV2 || !visibleModels.length} onPress={() => setSettings('model')} />
        {reasoningLabel ? <ListRow title={t('chat:composer.reasoning')}
          right={() => <ComposerSettingValue value={reasoningLabel} />}
          onPress={() => setSettings('model')} /> : null}
      </OverlaySheet>
      {autoApproveAvailable && !workspaceMismatch ? <OverlaySheet variant="actions" fitContent testID="chat-composer-approvals-sheet"
        visible={settings === 'approvals'} title={t('chat:composer.approvals')} onClose={() => setSettings(undefined)}>
        <View accessibilityRole="radiogroup">
          {[false, true].map((enabled) => <ListRow key={String(enabled)}
            title={t(enabled ? 'chat:composer.autoApproveEnabled' : 'chat:composer.askPermission')}
            description={enabled ? t('chat:composer.autoApproveDescription') : undefined}
            accessibilityRole="radio" accessibilityState={{ checked: autoApprove === enabled }} aria-checked={autoApprove === enabled}
            left={({ color }) => <Icon name={getAutoApproveIcon(enabled)} size={22} color={enabled ? palette.warning : color} />}
            right={() => autoApprove === enabled ? <Icon name="check" size={20} color={palette.text} /> : null}
            onPress={() => {
              setSettings(undefined);
              if (autoApprove !== enabled) onSetAutoApprove(enabled);
            }} />)}
        </View>
      </OverlaySheet> : null}
      {modelPicker}
      <AgentPicker
        agents={availableAgents}
        onClose={() => setSettings('menu')}
        onSelect={(mode) => {
          setSettings('menu');
          onAgentSelect(mode);
        }}
        selectedValue={selectedAgent}
        loading={agentsLoading}
        visible={settings === 'agent'}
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

function ComposerSettingValue({ value }: { value: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
    <Text numberOfLines={2} style={{ flexShrink: 1 }} className="text-muted-foreground" variant="description">{value}</Text>
    <Icon name="chevron-right" size={18} />
  </View>;
}
