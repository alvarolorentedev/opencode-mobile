type DraftPresentation = { draft?: string; attachments?: unknown[]; context?: unknown[]; quotes?: unknown[] };

function connectionUiScope(owner: string) {
  try {
    const parsed = JSON.parse(owner) as unknown;
    return Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : owner;
  } catch {
    return owner;
  }
}

/**
 * Session drafts are keyed by connection + session, not the project directory.
 * The retained map is in-memory only, so this needs no persisted migration; it
 * makes a draft survive a move or any workspace rebind.
 */
export function composerDraftKey(owner: string, sessionId?: string) {
  return sessionId
    ? `composer:session:${JSON.stringify([connectionUiScope(owner), sessionId])}`
    : `composer:${owner}`;
}

export function composerFailedInputKey(owner: string, sessionId?: string) {
  return sessionId
    ? `failed-input:session:${JSON.stringify([connectionUiScope(owner), sessionId])}`
    : `failed-input:${owner}`;
}

export function hasComposerDraft(presentation: ReadonlyMap<string, unknown>, owner: string, sessionId: string) {
  const value = presentation.get(composerDraftKey(owner, sessionId)) as DraftPresentation | undefined;
  if (value && (value.draft?.trim() || value.attachments?.length || value.context?.length || value.quotes?.length)) return true;
  const failed = presentation.get(composerFailedInputKey(owner, sessionId)) as DraftPresentation | undefined;
  return Boolean(failed && (failed.draft?.trim() || failed.attachments?.length || failed.context?.length || failed.quotes?.length));
}
