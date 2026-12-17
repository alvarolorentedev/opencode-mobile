import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ScreenHeader } from '@/shared/ui/screen-header';
import { Portal } from '@/shared/ui/portal';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Text } from '@/shared/ui/text';

import { Colors } from '@/shared/ui/theme/theme';
import type { Session } from '@/shared/protocol/opencode/types';

import { ConversationOverlay } from '@/features/chat/ui/chat-overlay';
import { ChatWorkspaceContext } from '@/features/chat/ui/chat-workspace-context';
import type { SessionSwipeDirection } from '@/features/chat/model/session-swipe';
import type { ConversationConfirmationState, ConversationInputPhase, ConversationPhase, ConversationReadbackPhase } from '@/features/voice/index';

type Palette = typeof Colors.light;

type ChatHeaderProps = {
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'error';
  conversation: {
    active: boolean;
    sessionId?: string;
    confirmation?: ConversationConfirmationState;
    feedback?: string;
    inputPhase: ConversationInputPhase;
    latestHeardText?: string;
    level: number;
    phase: ConversationPhase;
    readbackPhase: ConversationReadbackPhase;
    wakePhrase: string;
  };
  voiceTargetTitle: string;
  voiceWorking: boolean;
  voiceTranscriptRows?: any[];
  voicePendingPermissions?: any[];
  voicePendingQuestions?: any[];
  onReplyToPermission?: (requestId: string, reply: 'once' | 'always' | 'reject') => void;
  onReplyToQuestion?: (requestId: string, answers: any[]) => void;
  onRejectQuestion?: (requestId: string) => void;
  insetsTop: number;
  onStopConversation: () => void;
  onToggleConversationMode: () => void;
  conversationModeAvailable: boolean;
  onOpenSessionMenu: () => void;
  onOpenSessionSheet: () => void;
  onSwitchSession: (direction: SessionSwipeDirection) => void;
  palette: Palette;
  selectedSession?: Session;
  newChat?: boolean;
  drawerDisabled?: boolean;
};

export function ChatHeader({
  connectionStatus,
  conversation,
  voiceTargetTitle,
  insetsTop,
  onStopConversation,
  onToggleConversationMode,
  conversationModeAvailable,
  onOpenSessionMenu,
  onOpenSessionSheet,
  onSwitchSession,
  palette,
  selectedSession,
  newChat,
  drawerDisabled,
  voiceWorking,
  voiceTranscriptRows,
  voicePendingPermissions,
  voicePendingQuestions,
  onReplyToPermission,
  onReplyToQuestion,
  onRejectQuestion,
}: ChatHeaderProps) {
  const { t } = useTranslation();
  const title = newChat ? t('chat:newChat.title') : selectedSession?.title || t('chat:header.untitledChat');
  return (
    <>
      <ScreenHeader style={{ backgroundColor: palette.background, paddingHorizontal: 4, elevation: 0 }}>
        <Button variant="ghost" size="icon" accessibilityLabel={t('chat:header.openChats', { title })}
          disabled={drawerDisabled} onPress={onOpenSessionMenu}
          accessibilityActions={newChat ? undefined : [
            { name: 'decrement', label: t('chat:header.previousChat') },
            { name: 'increment', label: t('chat:header.nextChat') },
          ]} onAccessibilityAction={newChat ? undefined : (event) => {
            if (event.nativeEvent.actionName === 'increment') onSwitchSession('next');
            else if (event.nativeEvent.actionName === 'decrement') onSwitchSession('previous');
          }}><HeaderGlyph name="menu" color={palette.text} border={palette.border} /></Button>
        {newChat ? <Text variant="title">{title}</Text> : <>
        <ChatWorkspaceContext title={title} />
        <Button testID="chat-conversation-mode" variant="ghost" size="icon"
          accessibilityLabel={t(conversation.active ? 'chat:header.stopConversationMode' : 'chat:header.startConversationMode')}
          disabled={!conversation.active && !conversationModeAvailable}
          onPress={onToggleConversationMode}><HeaderGlyph name="waveform" color={palette.tint} background={palette.bubbleUser} /></Button>
        <Button testID="chat-session-sheet-button" onPress={onOpenSessionSheet} accessibilityLabel={t('chat:header.sessionActions')} variant="ghost" size="icon"><HeaderGlyph name="dots-horizontal" color={palette.text} border={palette.border} /></Button>
        </>}
      </ScreenHeader>
      <Portal>{!newChat && conversation.active ? (
          <ConversationOverlay
            confirmation={conversation.confirmation}
            connectionStatus={connectionStatus}
            feedback={conversation.feedback}
            inputPhase={conversation.inputPhase}
            insetsTop={insetsTop}
            level={conversation.level}
            onStop={onStopConversation}
            phase={conversation.phase}
            sessionTitle={voiceTargetTitle}
            targetKey={conversation.sessionId}
            wakePhrase={conversation.wakePhrase}
            working={voiceWorking}
            transcriptRows={voiceTranscriptRows}
            currentPendingPermissions={voicePendingPermissions}
            currentPendingQuestions={voicePendingQuestions}
            onReplyToPermission={onReplyToPermission}
            onReplyToQuestion={onReplyToQuestion}
            onRejectQuestion={onRejectQuestion}
          />
        ) : null}</Portal>
    </>
  );
}

function HeaderGlyph({ name, color, border, background }: { name: string; color: string; border?: string; background?: string }) {
  return <View style={{ width: 36, height: 36, borderRadius: 18, borderWidth: border ? 1 : 0,
    borderColor: border, backgroundColor: background, alignItems: 'center', justifyContent: 'center' }}>
    <Icon name={name} size={22} color={color} />
  </View>;
}
