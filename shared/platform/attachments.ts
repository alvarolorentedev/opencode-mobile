import { base64 } from '@scure/base';
import { Platform } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';

import { mediaHashFromUri } from '@/shared/protocol/opencode/attachment';
import { attachmentKind as classifyAttachment } from '@/shared/presentation/attachment-kind';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
// Stored media is only fetched for an explicit preview, save or playback, and
// the SDK buffers the whole blob before it can be measured. This is a preview
// bound, not a transport bound: matching the project preview ceiling keeps one
// large video from exhausting memory on a phone.
export const MAX_MEDIA_REFERENCE_BYTES = 25 * 1024 * 1024;

export type AttachmentReadOptions = {
  signal?: AbortSignal;
  // Resolves a `media:<hash>` reference through the connected SDK.
  readMedia?: (hash: string, signal?: AbortSignal) => Promise<Uint8Array>;
  // Same-origin, credential-bearing transport for server-hosted attachment URLs.
  transport?: (uri: string, signal?: AbortSignal) => Promise<Response>;
};

async function readMediaReference(attachment: PromptAttachment, options: AttachmentReadOptions) {
  const hash = mediaHashFromUri(attachment.uri);
  if (!hash) return undefined;
  if (!options.readMedia) throw new Error('Attachment content is unavailable.');
  // `bytes` is optional server metadata. When present it is checked before the
  // buffered SDK request; the post-read check remains the hard safeguard.
  if (typeof attachment.bytes === 'number' && Number.isSafeInteger(attachment.bytes) && attachment.bytes >= 0
    && attachment.bytes > MAX_MEDIA_REFERENCE_BYTES) {
    throw new Error('File exceeds the preview limit.');
  }
  const bytes = await options.readMedia(hash, options.signal);
  if (bytes.byteLength > MAX_MEDIA_REFERENCE_BYTES) throw new Error('File exceeds the preview limit.');
  return bytes;
}

// `media:` refs name blobs whose lifetime the server may end as soon as their
// owning message or inbox row is removed. A recovery that promises the input
// back must therefore copy those bytes into a self-contained data URL first.
// Everything else already has an independent lifetime and is returned as-is.
export async function preserveMediaAttachment(attachment: PromptAttachment, options: AttachmentReadOptions = {}): Promise<PromptAttachment> {
  if (!isMediaReference(attachment)) return attachment;
  const bytes = await readMediaReference(attachment, options);
  if (!bytes) throw new Error('Attachment content is unavailable.');
  return { ...attachment, uri: `data:${attachment.mime || 'application/octet-stream'};base64,${base64.encode(bytes)}` };
}

export function pickedAttachment(asset: { uri: string; base64?: string; mimeType?: string; name: string; size?: number; width?: number; height?: number }): PromptAttachment {
  const mime = asset.mimeType || 'application/octet-stream';
  const uri = asset.base64 ? asset.base64.startsWith('data:') ? asset.base64 : `data:${mime};base64,${asset.base64}` : asset.uri;
  if (Platform.OS === 'web' && asset.base64 && asset.uri.startsWith('blob:')) URL.revokeObjectURL(asset.uri);
  return {
    uri,
    mime,
    filename: asset.name,
    ...(typeof asset.size === 'number' && Number.isSafeInteger(asset.size) && asset.size >= 0 ? { bytes: asset.size } : {}),
    ...(typeof asset.width === 'number' && Number.isSafeInteger(asset.width) && asset.width > 0 ? { width: asset.width } : {}),
    ...(typeof asset.height === 'number' && Number.isSafeInteger(asset.height) && asset.height > 0 ? { height: asset.height } : {}),
  };
}

// Stored media resolves only when a preview, save or playback asks for it.
// Tiles use this to avoid resolving every reference in a transcript.
export function isMediaReference(attachment: PromptAttachment) {
  return mediaHashFromUri(attachment.uri) !== undefined;
}

export function attachmentThumbnailUri(attachment: PromptAttachment) {
  return isMediaReference(attachment) ? undefined : attachment.uri;
}

export function attachmentKind(attachment: PromptAttachment) {
  return classifyAttachment(attachment);
}

export function dataUrlBytes(uri: string) {
  const match = uri.match(/^data:([^,]*),([\s\S]*)$/i);
  if (!match) throw new Error('Invalid attachment data.');
  const encoded = assertDataUrlSize(match[1], match[2]);
  const bytes = /;base64$/i.test(match[1])
    ? base64.decode(encoded)
    : new TextEncoder().encode(decodeURIComponent(encoded));
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('File exceeds the 10 MB attachment limit.');
  return bytes;
}

function assertSize(bytes: number) {
  if (bytes > MAX_ATTACHMENT_BYTES) throw new Error('File exceeds the 10 MB attachment limit.');
}

function assertDataUrlSize(header: string, encoded: string) {
  if (/;base64$/i.test(header)) {
    const compact = encoded.replace(/\s/g, '');
    assertSize(Math.floor(compact.length * 3 / 4) - (compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0));
    return compact;
  }
  let bytes = 0;
  for (let index = 0; index < encoded.length; index++) {
    if (encoded[index] === '%') { index += 2; bytes++; }
    else {
      const point = encoded.codePointAt(index)!;
      bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
      if (point > 65535) index++;
    }
    assertSize(bytes);
  }
  return encoded;
}

async function readRemoteBytes(uri: string, options: AttachmentReadOptions = {}) {
  const signal = options.signal;
  const response = options.transport
    ? await options.transport(uri, signal)
    : await (Platform.OS === 'web' ? fetch : expoFetch)(uri, { signal });
  if (!response.ok) throw new Error('Could not read attachment.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Attachment streaming is unavailable.');
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', abort, { once: true });
  let total = 0;
  const chunks: Uint8Array[] = [];
  try {
    assertSize(Number(response.headers.get('content-length')) || 0);
    while (true) {
      if (signal?.aborted) throw new Error('Attachment read canceled.');
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      assertSize(total);
      chunks.push(value);
    }
    if (signal?.aborted) throw new Error('Attachment read canceled.');
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally { signal?.removeEventListener('abort', abort); abort(); reader.releaseLock(); }
}

export function validateAttachmentUri(uri: string) {
  if (!/^(data:|https?:\/\/|file:\/\/|content:\/\/|blob:|media:)/i.test(uri)) {
    throw new Error('Attachment content is unavailable.');
  }
  if (/^media:/i.test(uri) && !mediaHashFromUri(uri)) throw new Error('Attachment content is unavailable.');
  if (/^data:/i.test(uri)) {
    const comma = uri.indexOf(',');
    if (comma < 0) throw new Error('Invalid attachment data.');
    assertDataUrlSize(uri.slice(0, comma), uri.slice(comma + 1));
  }
}

export async function readAttachmentText(attachment: PromptAttachment, options: AttachmentReadOptions = {}) {
  if (options.signal?.aborted) throw new Error('Attachment read canceled.');
  const media = await readMediaReference(attachment, options);
  if (media) return new TextDecoder().decode(media);
  validateAttachmentUri(attachment.uri);
  if (attachment.uri.startsWith('data:')) return new TextDecoder().decode(dataUrlBytes(attachment.uri));
  if (Platform.OS !== 'web' && /^(file|content):/i.test(attachment.uri)) {
    const { File } = await import('expo-file-system');
    const file = new File(attachment.uri);
    if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('File exceeds the 10 MB attachment limit.');
    return file.text();
  }
  const bytes = await readRemoteBytes(attachment.uri, options);
  return new TextDecoder().decode(bytes);
}

let previewCounter = 0;
// Project files are read from the OpenCode API as bytes, so they bypass the
// chat attachment 10 MB limit. Callers decide whether a preview is appropriate.
export async function prepareAttachmentBytes(bytes: Uint8Array, mime: string, filename: string, signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Attachment read canceled.');
  if (Platform.OS === 'web') {
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;
    const uri = URL.createObjectURL(new Blob([buffer as ArrayBuffer], { type: mime }));
    return { uri, release: () => URL.revokeObjectURL(uri) };
  }
  const { File, Paths } = await import('expo-file-system');
  const name = filename.replace(/[^\w.-]/g, '_') || 'file';
  const file = new File(Paths.cache, `preview-${Date.now()}-${++previewCounter}-${name}`);
  try {
    if (signal?.aborted) throw new Error('Attachment read canceled.');
    file.create();
    await file.write(bytes);
    return { uri: file.uri, release: () => { if (file.exists) file.delete(); } };
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
}

export async function prepareAttachmentFile(attachment: PromptAttachment, options: AttachmentReadOptions = {}) {
  const { signal } = options;
  if (signal?.aborted) throw new Error('Attachment read canceled.');
  const media = await readMediaReference(attachment, options);
  if (media) return prepareAttachmentBytes(media, attachment.mime || 'application/octet-stream', attachment.filename || 'attachment', signal);
  validateAttachmentUri(attachment.uri);
  if (Platform.OS === 'web') {
    if (/^(https?:|blob:)/i.test(attachment.uri)) {
      const bytes = await readRemoteBytes(attachment.uri, options);
      const uri = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: attachment.mime || 'application/octet-stream' }));
      return { uri, release: () => URL.revokeObjectURL(uri) };
    }
    return { uri: attachment.uri, release: () => {} };
  }
  const { File, Paths } = await import('expo-file-system');
  if (/^(file|content):/i.test(attachment.uri)) {
    assertSize(new File(attachment.uri).size);
    return { uri: attachment.uri, release: () => {} };
  }
  const name = (attachment.filename || 'attachment').replace(/[^\w.-]/g, '_');
  const file = new File(Paths.cache, `preview-${Date.now()}-${++previewCounter}-${name}`);
  try {
    const bytes = attachment.uri.startsWith('data:') ? dataUrlBytes(attachment.uri) : await readRemoteBytes(attachment.uri, options);
    if (signal?.aborted) throw new Error('Attachment read canceled.');
    file.create();
    await file.write(bytes);
    if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('File exceeds the 10 MB attachment limit.');
    return { uri: file.uri, release: () => { if (file.exists) file.delete(); } };
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
}

async function downloadOnWeb(uri: string, filename: string) {
  if (/^https?:/i.test(uri)) {
    window.open(uri, '_blank', 'noopener,noreferrer');
    return;
  }
  const href = uri.startsWith('data:')
    ? URL.createObjectURL(new Blob([dataUrlBytes(uri).buffer as ArrayBuffer], { type: uri.match(/^data:([^;,]*)/i)?.[1] || 'application/octet-stream' }))
    : uri;
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.click();
  if (href !== uri) setTimeout(() => URL.revokeObjectURL(href), 1000);
}

async function shareNative(uri: string, mime: string | undefined, filename: string | undefined) {
  const sharing = await import('expo-sharing');
  if (!await sharing.isAvailableAsync()) throw new Error('No compatible document viewer is available.');
  await sharing.shareAsync(uri, { mimeType: mime, dialogTitle: filename });
}

// Materializes bytes the app produced (an export, a resolved media reference)
// into the existing temporary-file lifecycle and hands them to the platform
// save/share surface. The temporary copy is always released.
export async function saveAttachmentBytes(bytes: Uint8Array, mime: string, filename: string, signal?: AbortSignal) {
  const file = await prepareAttachmentBytes(bytes, mime, filename, signal);
  try {
    if (Platform.OS === 'web') await downloadOnWeb(file.uri, filename);
    else await shareNative(file.uri, mime, filename);
  } finally {
    file.release();
  }
}

export async function openAttachmentExternally(attachment: PromptAttachment, options: AttachmentReadOptions = {}) {
  const media = await readMediaReference(attachment, options);
  if (media) {
    await saveAttachmentBytes(media, attachment.mime || 'application/octet-stream', attachment.filename || 'attachment', options.signal);
    return;
  }
  validateAttachmentUri(attachment.uri);
  if (Platform.OS === 'web') {
    await downloadOnWeb(attachment.uri, attachment.filename || 'attachment');
    return;
  }
  const file = await prepareAttachmentFile(attachment, options);
  try {
    await shareNative(file.uri, attachment.mime, attachment.filename);
  } finally {
    file.release();
  }
}
