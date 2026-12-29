type DraftPresentation = { draft?: string; attachments?: unknown[]; context?: unknown[]; quotes?: unknown[] };

function attachmentUris(value: unknown) {
  if (!value || typeof value !== 'object') return [];
  const attachments = (value as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return [];
  const uris: string[] = [];
  for (const attachment of attachments) {
    if (!attachment || typeof attachment !== 'object') continue;
    const uri = (attachment as { uri?: unknown }).uri;
    if (typeof uri === 'string') uris.push(uri);
  }
  return uris;
}

export function presentationAttachmentUris(presentation: ReadonlyMap<string, unknown>) {
  const uris = new Set<string>();
  for (const value of presentation.values()) {
    for (const uri of attachmentUris(value)) uris.add(uri);
  }
  return uris;
}

export function removedAttachmentUris(previous: unknown, next: unknown) {
  const removed = new Set<string>();
  if (previous === next) return removed;
  const before = attachmentUris(previous);
  if (!before.length) return removed;
  const after = new Set(attachmentUris(next));
  for (const uri of before) if (!after.has(uri)) removed.add(uri);
  return removed;
}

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
