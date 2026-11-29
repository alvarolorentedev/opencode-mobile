import type { PromptOutbox } from '@/runtime/core';
import { PromptPreparationConflictError, type PendingPrompt, type PromptInput } from '@/shared/protocol/opencode/prompt-inbox';

export type PromptOutboxEntry = PromptOutbox['bySession'][string][number];

export const MAX_PREPARE_ATTEMPTS = 3;
export const RETRY_DELAYS_MS = [3_000, 10_000, 30_000] as const;
const AMBIGUOUS_STATUS = new Set([408, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

export function promptText(input: PromptInput) {
  return (input.parts ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('\n\n');
}

export function keyOf(sessionId: string, id: string) {
  return `${sessionId}\0${id}`;
}

export function mergePrompts(server: PendingPrompt[], local: PromptOutboxEntry[]) {
  const byId = new Map<string, PendingPrompt>();
  for (const entry of local) byId.set(entry.prompt.id, entry.prompt);
  // The server copy wins when the same prompt is both local and admitted.
  for (const prompt of server) byId.set(prompt.id, prompt);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

function statusOf(error: unknown) {
  const record = error as { status?: unknown; cause?: { status?: unknown } } | undefined;
  const status = record?.status ?? record?.cause?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Shared transport/gateway classification for requests that may have landed. */
export function isAmbiguousFailure(error: unknown): boolean {
  const status = statusOf(error);
  return status === undefined || AMBIGUOUS_STATUS.has(status);
}

// Preparation never reached admission. A conflict is definite; transport and
// gateway failures are safe to retry because no prompt was admitted.
export function classifyPrepareFailure(error: unknown): 'retry' | 'reject' {
  if (error instanceof PromptPreparationConflictError) return 'reject';
  const status = statusOf(error);
  if (status === undefined || AMBIGUOUS_STATUS.has(status)) return 'retry';
  return 'reject';
}

// Admission may have reached the server. Anything without a definite response
// is ambiguous and must never be replayed automatically. 409 is definite but
// means the ID conflicts with another record, so it is not retryable either.
export function classifyAdmissionFailure(error: unknown): 'ambiguous' | 'reject' {
  return isAmbiguousFailure(error) ? 'ambiguous' : 'reject';
}
