import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';

// Pure classification shared by the composer, transcript tiles and the session
// gallery. No IO, so the gallery model can run without the platform layer.
export function attachmentKind(attachment: Pick<PromptAttachment, 'uri' | 'mime' | 'filename'>) {
  const mime = attachment.mime || attachment.uri.match(/^data:([^;,]+)/i)?.[1] || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(attachment.filename || '')) return 'video';
  if (mime.startsWith('text/') || /^(application\/(json|xml|javascript))$/.test(mime)
    || /\.(txt|md|csv|json|xml|log|js|ts|tsx|py|yaml|yml)$/i.test(attachment.filename || '')) return 'text';
  return 'document';
}
