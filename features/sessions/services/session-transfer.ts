import type { JsonValue, SessionInfo, SessionTransferData } from '@opencode/client';

import { Platform } from 'react-native';

// Imports are admitted from a local document before the server sees them, so
// both the byte budget and the message count are bounded here. 25 MB matches
// the project preview ceiling: a transcript with inline media can be large, but
// it must still fit comfortably in memory on a phone.
const MAX_TRANSFER_BYTES = 25 * 1024 * 1024;
export const MAX_TRANSFER_MESSAGES = 5_000;

export type TransferImportFailure =
  | 'tooLarge'
  | 'unreadable'
  | 'structure'
  | 'identity'
  | 'messages'
  | 'subagent'
  | 'unavailable';

export class TransferImportError extends Error {
  constructor(readonly reason: TransferImportFailure) {
    super(`Session import was rejected: ${reason}`);
    this.name = 'TransferImportError';
  }
}

export type ImportedTransfer = {
  info: Omit<ExperimentalImportInfo, 'permissions' | 'metadata' | 'revert'> & Record<string, unknown>;
  messages: JsonValue[];
  title: string;
  sessionId: string;
  createdAt?: number;
};

type ExperimentalImportInfo = {
  id: string;
  projectID: string;
  parentID?: string;
  permissions?: unknown;
  metadata?: unknown;
  revert?: unknown;
  title?: string;
  time?: { created?: number };
  [key: string]: unknown;
};

function readTitle(info: Record<string, unknown>) {
  return typeof info.title === 'string' && info.title.trim() ? info.title : undefined;
}

// Imported sessions are conversation content, not a running configuration.
// Permission rules, opaque session metadata and a staged revert are operational
// state: they can grant tool access, trigger app behaviour or alter the
// transcript view, so they never cross from a file into a live session.
export function sanitizeImportedInfo(info: ExperimentalImportInfo) {
  const { permissions: _permissions, metadata: _metadata, revert: _revert, ...rest } = info;
  return rest;
}

export function parseTransfer(bytes: Uint8Array): ImportedTransfer {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new TransferImportError('structure');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TransferImportError('structure');
  const record = value as { info?: unknown; messages?: unknown };
  if (!record.info || typeof record.info !== 'object') throw new TransferImportError('structure');
  const info = record.info as ExperimentalImportInfo;
  if (typeof info.id !== 'string' || !info.id.startsWith('ses')) throw new TransferImportError('identity');
  if (typeof info.projectID !== 'string') throw new TransferImportError('identity');
  // A child session needs a parent that already exists in the destination
  // project. This phase only admits roots; the server rejects a missing parent
  // after the file has already been read, which is not a useful failure here.
  if (typeof info.parentID === 'string' && info.parentID) throw new TransferImportError('subagent');
  if (!Array.isArray(record.messages)) throw new TransferImportError('messages');
  if (record.messages.length > MAX_TRANSFER_MESSAGES) throw new TransferImportError('messages');
  if (record.messages.some((message) => !message || typeof message !== 'object')) throw new TransferImportError('messages');
  const sanitized = sanitizeImportedInfo(info);
  return {
    info: sanitized as ImportedTransfer['info'],
    messages: record.messages as JsonValue[],
    title: readTitle(info) ?? info.id,
    sessionId: info.id,
    createdAt: typeof info.time?.created === 'number' ? info.time.created : undefined,
  };
}

export function exportFileName(title: string | undefined, sanitize: boolean) {
  // A redacted export carries placeholders, not content, so it must not leak
  // the real title through the filename either.
  if (sanitize) return 'session-export.json';
  const cleaned = (title ?? '').replace(/[/\\:?%*|"<>]/g, ' ').replace(/\s+/g, ' ').trim();
  return `${cleaned.slice(0, 80) || 'session-export'}.json`;
}

export async function exportSessionData(client: { api?: { experimental: { session: { export: (input: { sessionID: string; sanitize?: boolean }, options?: { signal?: AbortSignal }) => Promise<SessionTransferData> } } } }, sessionId: string, sanitize: boolean, signal?: AbortSignal) {
  if (!client.api) throw new TransferImportError('unavailable');
  const data = await client.api.experimental.session.export({ sessionID: sessionId, sanitize }, { signal });
  return `${JSON.stringify(data, null, 2)}\n`;
}

export async function saveSessionExport(title: string | undefined, sanitize: boolean, text: string, signal?: AbortSignal) {
  // Loaded on use: parsing an import must not pull the attachment platform in.
  const { saveAttachmentBytes } = await import('@/shared/platform/attachments');
  await saveAttachmentBytes(new TextEncoder().encode(text), 'application/json', exportFileName(title, sanitize), signal);
}

export function importRequest(transfer: ImportedTransfer, directory: string) {
  return {
    info: transfer.info,
    messages: transfer.messages,
    location: { directory },
  } as unknown as import('@opencode/client').ExperimentalSessionImportInput;
}

export async function importSession(client: { api?: { experimental: { session: { import: (input: import('@opencode/client').ExperimentalSessionImportInput, options?: { signal?: AbortSignal }) => Promise<SessionInfo> } } } }, transfer: ImportedTransfer, directory: string) {
  if (!client.api) throw new TransferImportError('unavailable');
  return client.api.experimental.session.import(importRequest(transfer, directory));
}

export type PickedTransferFile = { uri: string; size?: number; name: string };

export async function readTransferFile(asset: PickedTransferFile): Promise<Uint8Array> {
  if (typeof asset.size === 'number' && asset.size > MAX_TRANSFER_BYTES) throw new TransferImportError('tooLarge');
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri).catch(() => undefined);
    if (!response?.ok) throw new TransferImportError('unreadable');
    if (Number(response.headers.get('content-length')) > MAX_TRANSFER_BYTES) throw new TransferImportError('tooLarge');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_TRANSFER_BYTES) throw new TransferImportError('tooLarge');
    return bytes;
  }
  const { File } = await import('expo-file-system');
  const file = new File(asset.uri);
  // Read the declared size first; the byte array is allocated only inside the
  // budget.
  if (file.size > MAX_TRANSFER_BYTES) throw new TransferImportError('tooLarge');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_TRANSFER_BYTES) throw new TransferImportError('tooLarge');
  return bytes;
}
