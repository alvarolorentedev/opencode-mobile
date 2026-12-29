import { releaseUnusedStagedAttachments } from '@/shared/platform/staged-attachments';
import { presentationAttachmentUris, removedAttachmentUris } from '@/shared/presentation/composer-draft';

function presentationOwner(key: string) {
  const [kind, ...encoded] = key.split(':');
  const rest = encoded[0] === 'session' ? encoded.slice(1) : encoded;
  if (!['editor', 'composer', 'failed-input', 'scroll'].includes(kind)) return undefined;
  try {
    const parsed = JSON.parse(rest.join(':'));
    const owner = Array.isArray(parsed) ? parsed[0] : parsed;
    if (typeof owner !== 'string') return undefined;
    if (kind !== 'editor' && kind !== 'scroll') {
      try {
        const nested = JSON.parse(owner);
        if (Array.isArray(nested) && typeof nested[0] === 'string') return nested[0];
      } catch {
        return owner;
      }
    }
    return owner;
  } catch { return undefined; }
}

export function reconcilePresentationStagedFiles(presentation: ReadonlyMap<string, unknown>) {
  releaseUnusedStagedAttachments(presentationAttachmentUris(presentation));
}

// Every retained draft mutation passes through these helpers so staged share
// files are released from the presentation map itself, not from each caller.
export function setPresentationValue(presentation: Map<string, unknown>, key: string, value: unknown) {
  const previous = presentation.get(key);
  presentation.set(key, value);
  if (removedAttachmentUris(previous, value).size) reconcilePresentationStagedFiles(presentation);
}

export function deletePresentationValue(presentation: Map<string, unknown>, key: string) {
  const previous = presentation.get(key);
  if (!presentation.delete(key)) return;
  if (removedAttachmentUris(previous, undefined).size) reconcilePresentationStagedFiles(presentation);
}

export function clearWorkspacePresentation(presentation: Map<string, unknown>, connectionId: string) {
  let released = false;
  for (const key of [...presentation.keys()]) {
    if (presentationOwner(key) !== connectionId) continue;
    const previous = presentation.get(key);
    if (presentation.delete(key) && removedAttachmentUris(previous, undefined).size) released = true;
  }
  if (released) reconcilePresentationStagedFiles(presentation);
}

export function hasWorkspaceDrafts(presentation: Map<string, unknown>, connectionId?: string) {
  return [...presentation.entries()].some(([key, value]) => {
    const composer = key.startsWith('composer:') || key.startsWith('failed-input:');
    if (!composer && !key.startsWith('editor:')) return false;
    if (connectionId && presentationOwner(key) !== connectionId) return false;
    if (!value || typeof value !== 'object') return false;
    if (composer) {
      const draft = value as { draft?: string; attachments?: unknown[] };
      return Boolean(draft.draft || draft.attachments?.length);
    }
    if (key.startsWith('editor:')) {
      const draft = value as { original: string; value: string };
      return draft.original !== draft.value;
    }
    return false;
  });
}
