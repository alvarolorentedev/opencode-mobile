import type { FilePartInput } from '@/shared/protocol/opencode/message-types';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';

export function promptAttachment(part: FilePartInput): PromptAttachment {
  return {
    uri: part.url,
    mime: part.mime,
    filename: part.filename,
    ...(part.bytes !== undefined ? { bytes: part.bytes } : {}),
    ...(part.width !== undefined ? { width: part.width } : {}),
    ...(part.height !== undefined ? { height: part.height } : {}),
  };
}

export function attachmentPart(attachment: PromptAttachment): FilePartInput {
  return {
    type: 'file',
    url: attachment.uri,
    mime: attachment.mime ?? 'application/octet-stream',
    filename: attachment.filename,
    ...(attachment.bytes !== undefined ? { bytes: attachment.bytes } : {}),
    ...(attachment.width !== undefined ? { width: attachment.width } : {}),
    ...(attachment.height !== undefined ? { height: attachment.height } : {}),
  };
}

export function liveAttachment(attachment: PromptAttachment) {
  return {
    url: attachment.uri,
    mime: attachment.mime,
    filename: attachment.filename,
    ...(attachment.bytes !== undefined ? { bytes: attachment.bytes } : {}),
    ...(attachment.width !== undefined ? { width: attachment.width } : {}),
    ...(attachment.height !== undefined ? { height: attachment.height } : {}),
  };
}
