import { mediaHashFromUri } from '@/shared/protocol/opencode/attachment';
import { preserveMediaAttachment } from '@/shared/platform/attachments';
import { attachmentPart } from '@/features/chat/model/prompt-attachment';
import type { PendingPrompt, PromptInput } from '@/shared/protocol/opencode/prompt-inbox';

export function serverPromptInput(sessionId: string, serverPrompt: PendingPrompt | undefined): PromptInput | undefined {
  if (!serverPrompt) return undefined;
  const parts: PromptInput['parts'] = [];
  if (serverPrompt.text) parts.push({ type: 'text', text: serverPrompt.text });
  for (const attachment of serverPrompt.attachments) parts.push(attachmentPart(attachment));
  return parts.length ? { sessionID: sessionId, parts, ...(serverPrompt.quotes?.length ? { quotes: serverPrompt.quotes } : {}) } : undefined;
}

// A cancelled inbox row releases its blob refs; a blob with no other ref is
// deleted. Copy only the refs whose owner is about to disappear so the
// restored prompt remains previewable and submittable. Inline and HTTP
// attachments already outlive the row and cost no request.
export async function preserveInputMedia(input: PromptInput, readMedia: (hash: string, signal?: AbortSignal) => Promise<Uint8Array>): Promise<PromptInput> {
  if (!input.parts.some((part) => part.type === 'file' && mediaHashFromUri(part.url))) return input;
  const uris = new Map<string, string>();
  for (const part of input.parts) {
    if (part.type !== 'file' || !mediaHashFromUri(part.url) || uris.has(part.url)) continue;
    const preserved = await preserveMediaAttachment({
      uri: part.url,
      mime: part.mime,
      filename: part.filename,
      ...(part.bytes !== undefined ? { bytes: part.bytes } : {}),
      ...(part.width !== undefined ? { width: part.width } : {}),
      ...(part.height !== undefined ? { height: part.height } : {}),
    }, { readMedia });
    uris.set(part.url, preserved.uri);
  }
  return { ...input, parts: input.parts.map((part) => part.type === 'file' && uris.has(part.url) ? { ...part, url: uris.get(part.url)! } : part) };
}
