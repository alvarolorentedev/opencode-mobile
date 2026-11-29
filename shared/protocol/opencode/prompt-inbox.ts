import type { FilePartInput, TextPartInput } from '@/shared/protocol/opencode/message-types';

export type PromptAttachment = { uri: string; mime?: string; filename?: string };
export type PromptDelivery = 'steer' | 'queue';
export type PromptMention = { start: number; end: number; text: string };
export type PromptContextItem =
  | { kind: 'file'; path: string; token: string }
  | { kind: 'agent'; name: string; token: string }
  | { kind: 'skill'; id: string; name: string; token: string };
export type CommandOptions = {
  agent?: string;
  messageId?: string;
  attachments?: PromptAttachment[];
  context?: PromptContextItem[];
};
export type PromptPreparation = {
  agent: boolean;
  model: boolean;
  instructions: boolean;
};
export const EMPTY_PREPARATION: PromptPreparation = { agent: false, model: false, instructions: false };

// The session's current selection no longer matches the prompt's captured
// selection. The caller must surface this and keep the input for review
// instead of overwriting the newer choice.
export class PromptPreparationConflictError extends Error {
  constructor(readonly field: 'agent' | 'model') {
    super(`The session ${field} changed while this prompt was waiting. Review it and send again.`);
    this.name = 'PromptPreparationConflictError';
  }
}
export type PromptInput = {
  // Stable server-schema message ID. Reusing it makes admission retries safe.
  id?: string;
  sessionID: string;
  parts: (TextPartInput | FilePartInput)[];
  agent?: string;
  model?: { providerID: string; modelID: string };
  system?: string;
  variant?: string;
  context?: PromptContextItem[];
};
export type PendingPrompt = {
  id: string;
  sessionId: string;
  createdAt: number;
  text: string;
  attachments: PromptAttachment[];
  delivery: PromptDelivery;
  // queued: held before admission; uncertain: the admission request may have
  // reached the server and must never be replayed automatically; rejected: a
  // definite failure that kept the input for the user.
  state: 'sending' | 'waiting' | 'queued' | 'uncertain' | 'rejected';
  error?: string;
};
// A server notice (for example a plugin command reply) that is waiting in the
// inbox for the next turn. It is display-only and must not resume the agent.
export type PendingNotice = {
  id: string;
  sessionId: string;
  createdAt: number;
  text: string;
  description?: string;
  // Plugin reports use the distinct notice card; synthetic notices default to
  // the existing server-notice rendering.
  kind?: 'server' | 'plugin';
};

export type PromptInboxApi = {
  // Applies the selected agent, model and session instructions. Missing steps
  // are skipped. A retry uses verify mode to reconcile authoritative session
  // state instead of re-applying a mutation whose response was lost.
  prepare: (input: PromptInput, prepared: PromptPreparation, options?: { verify?: boolean }) => Promise<void>;
  submit: (input: PromptInput, delivery: PromptDelivery) => Promise<PendingPrompt>;
  list: (sessionId: string) => Promise<PendingPrompt[]>;
  listNotices: (sessionId: string) => Promise<PendingNotice[]>;
  cancel: (sessionId: string, promptId: string) => Promise<void>;
};
