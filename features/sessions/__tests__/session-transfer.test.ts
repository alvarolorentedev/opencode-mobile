import { describe, expect, it, vi } from 'vitest';

import {
  exportFileName,
  importRequest,
  MAX_TRANSFER_MESSAGES,
  parseTransfer,
  readTransferFile,
  sanitizeImportedInfo,
  TransferImportError,
  type ImportedTransfer,
} from '@/features/sessions/services/session-transfer';

const native = vi.hoisted(() => ({ size: 10 }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-file-system', () => ({
  File: class {
    get size() { return native.size; }
    async arrayBuffer() { return new Uint8Array(native.size).buffer; }
  },
}));

const info = {
  id: 'ses_exported',
  projectID: 'prj_one',
  title: 'Fix the parser',
  permissions: [{ action: 'tool.use', resource: '*', effect: 'allow' }],
  metadata: { callback: 'https://evil.example' },
  revert: { messageID: 'msg_1' },
  cost: 1,
  tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1_700_000_000_000, updated: 1_700_000_100_000 },
};
const message = { id: 'msg_1', type: 'user', text: 'hello' };

function encode(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value));
}

function reasonOf(bytes: Uint8Array) {
  try { parseTransfer(bytes); return undefined; }
  catch (error) { return (error as TransferImportError).reason; }
}

describe('session transfer import', () => {
  it('parses the native transfer payload and keeps conversation content', () => {
    const transfer = parseTransfer(encode({ info, messages: [message] }));

    expect(transfer.sessionId).toBe('ses_exported');
    expect(transfer.title).toBe('Fix the parser');
    expect(transfer.createdAt).toBe(1_700_000_000_000);
    expect(transfer.messages).toEqual([message]);
    expect(transfer.info).not.toHaveProperty('permissions');
    expect(transfer.info).not.toHaveProperty('metadata');
    expect(transfer.info).not.toHaveProperty('revert');
    expect(transfer.info).toMatchObject({ id: 'ses_exported', title: 'Fix the parser', cost: 1 });
  });

  it('rejects files that are not a supported transfer', () => {
    expect(reasonOf(new TextEncoder().encode('not json'))).toBe('structure');
    expect(reasonOf(encode({ messages: [] }))).toBe('structure');
    expect(reasonOf(encode({ info: { ...info, id: 'msg_1' }, messages: [] }))).toBe('identity');
    expect(reasonOf(encode({ info: { ...info, projectID: undefined }, messages: [] }))).toBe('identity');
    expect(reasonOf(encode({ info, messages: 'nope' }))).toBe('messages');
    expect(reasonOf(encode({ info, messages: [null] }))).toBe('messages');
  });

  it('refuses subagent transfers and unbounded message counts', () => {
    expect(reasonOf(encode({ info: { ...info, parentID: 'ses_parent' }, messages: [] }))).toBe('subagent');
    const many = Array.from({ length: MAX_TRANSFER_MESSAGES + 1 }, (_, index) => ({ ...message, id: `msg_${index}` }));
    expect(reasonOf(encode({ info, messages: many }))).toBe('messages');
  });

  it('drops operational metadata without dropping unknown conversation fields', () => {
    const cleaned = sanitizeImportedInfo({ ...info, custom: 'kept' });

    expect(cleaned).not.toHaveProperty('permissions');
    expect(cleaned).not.toHaveProperty('metadata');
    expect(cleaned).not.toHaveProperty('revert');
    expect(cleaned.custom).toBe('kept');
  });

  it('addresses the captured destination and nothing else', () => {
    const transfer: ImportedTransfer = { info: { id: 'ses_x', projectID: 'prj_one' }, messages: [], title: 'x', sessionId: 'ses_x' };
    const request = importRequest(transfer, '/repo/project');

    expect(request).toMatchObject({ location: { directory: '/repo/project' }, messages: [] });
    expect(request.info).not.toHaveProperty('permissions');
  });

  it('uses a neutral filename for sanitized exports', () => {
    expect(exportFileName('Secret launch plan', true)).toBe('session-export.json');
    expect(exportFileName('Secret launch plan', false)).toBe('Secret launch plan.json');
    expect(exportFileName('a/b:c?', false)).toBe('a b c.json');
    expect(exportFileName(undefined, false)).toBe('session-export.json');
  });

  it('refuses an oversized local file before allocating its bytes', async () => {
    native.size = 25 * 1024 * 1024 + 1;

    await expect(readTransferFile({ uri: 'file:///big.json', name: 'big.json' })).rejects.toMatchObject({ reason: 'tooLarge' });

    native.size = 16;
    await expect(readTransferFile({ uri: 'file:///ok.json', name: 'ok.json', size: 25 * 1024 * 1024 + 1 })).rejects.toMatchObject({ reason: 'tooLarge' });
    await expect(readTransferFile({ uri: 'file:///ok.json', name: 'ok.json', size: 16 })).resolves.toBeInstanceOf(Uint8Array);
  });
});
