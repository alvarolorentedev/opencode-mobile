import { useCallback, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import type { ConnectionRecord, NewChatConfiguration, NewWorktreeChatResult, NewWorktreeChatTarget, SessionTarget, WorkspaceTarget } from '@/shared/contracts/workspace';
import type { ModelOption } from '@/shared/contracts/model-options';
import type { PromptAttachment, PromptContextItem } from '@/shared/protocol/opencode/prompt-inbox';
import type { Session } from '@/shared/protocol/opencode/types';
import { getConnectionUiScope } from '@/shared/contracts/connection-scope';

import { existingCheckout, type DraftCheckout, type DraftDestination } from '../model/new-chat-destination';

export type NewChatModel = { id: string; variant?: string };
export type NewChatSubmission = SessionTarget & {
  scope: string;
  authRevision: number;
  draft: string;
  attachments: PromptAttachment[];
  context: PromptContextItem[];
};

type Input = {
  connectionId: string;
  projectPath?: string;
  checkout?: DraftCheckout;
  destination: DraftDestination;
  connection?: ConnectionRecord;
  draft: string;
  attachments: PromptAttachment[];
  context: PromptContextItem[];
  agent?: string;
  selectedModel?: ModelOption;
  model?: NewChatModel;
  unattended?: boolean;
  busy?: 'worktree' | 'chat';
  canSend: boolean;
  createChat: (target: WorkspaceTarget, config?: NewChatConfiguration) => Promise<Session>;
  createChatInWorktree: (target: NewWorktreeChatTarget) => Promise<NewWorktreeChatResult>;
  onBusyChange: (busy: 'worktree' | 'chat' | undefined) => void;
  onDestinationChange: (destination: DraftDestination, createdPath?: string) => void;
  onCreated: (submission: NewChatSubmission) => void;
  t: (key: string) => string;
};

export function useNewChatSubmission({
  connectionId, projectPath, checkout, destination, connection, draft, attachments, context,
  agent, selectedModel, model, unattended, busy, canSend, createChat, createChatInWorktree,
  onBusyChange, onDestinationChange, onCreated, t,
}: Input) {
  const submitting = useRef(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const clearFeedback = useCallback(() => {
    setError(undefined);
    setNotice(undefined);
  }, []);

  async function send() {
    if (submitting.current || busy || !canSend || !connection || !projectPath || !checkout) return;
    submitting.current = true;
    onBusyChange(checkout.kind === 'new' ? 'worktree' : 'chat');
    const scope = getConnectionUiScope(connection.settings);
    const authRevision = connection.authRevision ?? 0;
    const config: NewChatConfiguration = {
      ...(agent ? { agent } : {}),
      ...(selectedModel ? { model: {
        providerID: selectedModel.providerID,
        id: selectedModel.modelID,
        ...(model?.variant && model.variant !== 'default' ? { variant: model.variant } : {}),
      } } : {}),
      ...(unattended ? { unattended: true } : {}),
    };
    setError(undefined);
    setNotice(undefined);
    Keyboard.dismiss();
    try {
      if (checkout.kind === 'new') {
        const result = await createChatInWorktree({ connectionId, projectRoot: projectPath, name: checkout.name.trim() || undefined, config });
        if (result.checkout && result.session) {
          onCreated({
            connectionId, scope, authRevision, projectPath: result.checkout.directory, sessionId: result.session.id,
            draft, attachments, context,
          });
          return;
        }
        if (result.checkout) {
          onDestinationChange({ ...destination, checkout: existingCheckout({ ...result.checkout, isMain: false }) }, result.checkout.directory);
          setNotice(t('chat:newChat.worktreeCreatedChatFailed'));
        }
        setError(result.error || t('chat:newChat.startChatFailed'));
        return;
      }
      const target = { connectionId, projectPath: checkout.directory };
      const session = await createChat(target, config);
      onCreated({ ...target, scope, authRevision, sessionId: session.id, draft, attachments, context });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('chat:newChat.startChatFailed'));
    } finally {
      onBusyChange(undefined);
      submitting.current = false;
    }
  }

  return { error, notice, setError, setNotice, clearFeedback, submitting, send };
}
