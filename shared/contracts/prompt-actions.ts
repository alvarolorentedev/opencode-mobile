export type SendPrompt = (sessionId: string, prompt: string, attachments?: { uri: string; mime?: string; filename?: string }[], context?: import('@/shared/protocol/opencode/prompt-inbox').PromptContextItem[], quotes?: import('@/shared/protocol/opencode/prompt-inbox').PromptQuote[]) => Promise<boolean>;

export type PromptAdmissionOutcome = 'accepted' | 'queued' | 'uncertain' | 'not-submitted';

export type SendingState = {
    sessionId?: string;
    active: boolean;
  };
