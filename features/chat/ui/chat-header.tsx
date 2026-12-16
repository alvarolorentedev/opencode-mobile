import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ScreenHeader } from '@/shared/ui/screen-header';
import { Portal } from '@/shared/ui/portal';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { Colors } from '@/shared/ui/theme/theme';
import type { Session } from '@/shared/protocol/opencode/types';

import { ConversationOverlay } from '@/features/chat/ui/chat-overlay';
import { ChatWorkspaceContext } from '@/features/chat/ui/chat-workspace-context';
import { styles, stylesClasses } from '@/features/chat/ui/chat-view-styles';
import type { SessionSwipeDirection } from '@/features/chat/model/session-swipe';
import type { ConversationConfirmationState, ConversationInputPhase, ConversationPhase, ConversationReadbackPhase } from '@/features/voice/index';

type Palette = typeof Colors.light;

type ChatHeaderProps = {
  connectionStatus: 'idle' | 'connecting' | 'connected' | 'error';
  conversation: {
    active: boolean;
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
  voiceTranscriptRows?: any[];
  voicePendingPermissions?: any[];
  voicePendingQuestions?: any[];
  onReplyToPermission?: (requestId: string, reply: 'once' | 'always' | 'reject') => void;
  onReplyToQuestion?: (requestId: string, answers: any[]) => void;
  onRejectQuestion?: (requestId: string) => void;
  insetsTop: number;
  onStopConversation: () => void;
  onCreateSession: () => void;
  onOpenSessionMenu: () => void;
  onOpenSessionSheet: () => void;
  onSwitchSession: (direction: SessionSwipeDirection) => void;
  palette: Palette;
  selectedSession?: Session;
};

export function ChatHeader({
  connectionStatus,
  conversation,
  voiceTargetTitle,
  insetsTop,
  onStopConversation,
  onCreateSession,
  onOpenSessionMenu,
  onOpenSessionSheet,
  onSwitchSession,
  palette,
  selectedSession,
  voiceTranscriptRows,
  voicePendingPermissions,
  voicePendingQuestions,
  onReplyToPermission,
  onReplyToQuestion,
  onRejectQuestion,
}: ChatHeaderProps) {
  const { t } = useTranslation();
  return (
    <>
      <ScreenHeader style={[styles.header, { backgroundColor: palette.surface }]}><View className={cn(stylesClasses.headerMain)}>
          <View className={cn(stylesClasses.headerSessionTextWrap)}>
            <View className="flex-row items-center">
              <Button variant="ghost" className="flex-1 min-w-0 justify-start px-2"
                accessibilityLabel={t('chat:header.openChats', { title: selectedSession?.title || t('chat:header.untitledChat') })}
                accessibilityActions={[
                  { name: 'decrement', label: t('chat:header.previousChat') },
                  { name: 'increment', label: t('chat:header.nextChat') },
                ]}
                onAccessibilityAction={(event) => {
                  if (event.nativeEvent.actionName === 'increment') onSwitchSession('next');
                  else if (event.nativeEvent.actionName === 'decrement') onSwitchSession('previous');
                }}
                onPress={onOpenSessionMenu}><Icon name="menu" size={24} />
                <Text numberOfLines={1} variant="title" className="flex-1 text-foreground"
                  accessibilityRole="header">{selectedSession?.title || t('chat:header.untitledChat')}</Text>
              </Button>
            </View>
          </View>
        </View><View className={cn(stylesClasses.headerActions)}>
          <Button accessibilityLabel={t('chat:header.newChat')} onPress={onCreateSession} variant="ghost" size="icon"><Icon name={"plus"} size={24} /></Button>
          <Button testID="chat-session-sheet-button" onPress={onOpenSessionSheet} accessibilityLabel={t('chat:header.sessionActions')} variant="ghost" size="icon"><Icon name={"dots-horizontal"} size={24} /></Button>
        </View></ScreenHeader><ChatWorkspaceContext />
      <Portal>{conversation.active ? (
          <ConversationOverlay
            confirmation={conversation.confirmation}
            connectionStatus={connectionStatus}
            feedback={conversation.feedback}
            inputPhase={conversation.inputPhase}
            insetsTop={insetsTop}
            latestUserText={conversation.latestHeardText}
            level={conversation.level}
            onStop={onStopConversation}
            phase={conversation.phase}
            readbackPhase={conversation.readbackPhase}
            sessionTitle={voiceTargetTitle}
            wakePhrase={conversation.wakePhrase}
            transcriptRows={voiceTranscriptRows}
            currentPendingPermissions={voicePendingPermissions}
            currentPendingQuestions={voicePendingQuestions}
            currentTodos={undefined}
            onReplyToPermission={onReplyToPermission}
            onReplyToQuestion={onReplyToQuestion}
            onRejectQuestion={onRejectQuestion}
          />
        ) : null}</Portal>
    </>
  );
}
