// @vitest-environment happy-dom

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useSessionImport } from '@/features/sessions/state/use-session-import';
import { renderHook } from '../../../tests/helpers/render-hook';

const mocks = vi.hoisted(() => ({
  picker: vi.fn(),
  readTransferFile: vi.fn(),
  parseTransfer: vi.fn(),
  importSession: vi.fn(),
}));

vi.mock('expo-document-picker', () => ({ getDocumentAsync: mocks.picker }));
vi.mock('@/features/sessions/services/session-transfer', () => ({
  readTransferFile: mocks.readTransferFile,
  parseTransfer: mocks.parseTransfer,
  importSession: mocks.importSession,
  TransferImportError: class TransferImportError extends Error {},
}));
vi.mock('@/runtime/core', () => ({ useProjectScope: () => scope }));

const transfer = { info: { id: 'ses_import', projectID: 'prj' }, messages: [], title: 'Imported', sessionId: 'ses_import' };
const originalClient = { __opencode: { contract: 'v2', directory: '/repo' } };
const otherClient = { __opencode: { contract: 'v2', directory: '/other' } };
let activeClient = originalClient;
const scope = {
  get client() { return activeClient; },
  directory: '/repo',
  isCurrentClient: (candidate: unknown) => candidate === activeClient,
};

async function choose(runtime: ReturnType<typeof renderHook<Parameters<typeof useSessionImport>, ReturnType<typeof useSessionImport>>>) {
  await act(async () => { await runtime.result.current.chooseFile(); });
}

describe('session import admission', () => {
  it('hides and refuses import on a V1 connection', async () => {
    activeClient = { __opencode: { contract: 'v1', directory: '/repo' } } as typeof originalClient;
    mocks.picker.mockResolvedValue({ canceled: true, assets: [] });
    const runtime = renderHook(useSessionImport, {});

    expect(runtime.result.current.supported).toBe(false);
    await choose(runtime);
    expect(mocks.picker).not.toHaveBeenCalled();
  });

  it('rejects a file selection that finishes after the destination connection changes', async () => {
    activeClient = originalClient;
    const gate = Promise.withResolvers<unknown>();
    mocks.picker.mockReturnValue(gate.promise);
    mocks.readTransferFile.mockResolvedValue(new Uint8Array([1]));
    mocks.parseTransfer.mockReturnValue(transfer);
    const runtime = renderHook(useSessionImport, {});

    const pending = runtime.result.current.chooseFile();
    activeClient = otherClient;
    gate.resolve({ canceled: false, assets: [{ uri: 'file:///session.json', name: 'session.json', size: 2 }] });
    await act(async () => { await pending; });

    expect(runtime.result.current.error).toBe('destination');
    expect(runtime.result.current.candidate).toBeUndefined();
    expect(mocks.importSession).not.toHaveBeenCalled();
  });

  it('opens only while the imported session still belongs to the active client', async () => {
    activeClient = originalClient;
    mocks.picker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///session.json', name: 'session.json', size: 2 }] });
    mocks.readTransferFile.mockResolvedValue(new Uint8Array([1]));
    mocks.parseTransfer.mockReturnValue(transfer);
    mocks.importSession.mockResolvedValue({ id: 'ses_import' });
    const runtime = renderHook(useSessionImport, {});
    await choose(runtime);
    let sessionId: string | undefined;
    await act(async () => { sessionId = await runtime.result.current.confirm(); });

    expect(sessionId).toBe('ses_import');
    expect(runtime.result.current.canOpenImportedSession('ses_import')).toBe(true);
    activeClient = otherClient;
    expect(runtime.result.current.canOpenImportedSession('ses_import')).toBe(false);
    act(() => runtime.result.current.reportDestinationChanged());
    expect(runtime.result.current.notice).toBe('importedElsewhere');
  });

  it('reports a completed import accurately when the active connection changes during admission', async () => {
    activeClient = originalClient;
    mocks.picker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///session.json', name: 'session.json', size: 2 }] });
    mocks.readTransferFile.mockResolvedValue(new Uint8Array([1]));
    mocks.parseTransfer.mockReturnValue(transfer);
    const gate = Promise.withResolvers<unknown>();
    mocks.importSession.mockReturnValue(gate.promise);
    const runtime = renderHook(useSessionImport, {});
    await choose(runtime);

    const pending = runtime.result.current.confirm();
    activeClient = otherClient;
    gate.resolve({ id: 'ses_import' });
    let sessionId: string | undefined;
    await act(async () => { sessionId = await pending; });

    expect(sessionId).toBeUndefined();
    expect(runtime.result.current.error).toBeUndefined();
    expect(runtime.result.current.notice).toBe('importedElsewhere');
    expect(runtime.result.current.canOpenImportedSession('ses_import')).toBe(false);
  });

  it('never retries an uncertain import automatically and requires a new file', async () => {
    activeClient = originalClient;
    mocks.picker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///session.json', name: 'session.json', size: 2 }] });
    mocks.readTransferFile.mockResolvedValue(new Uint8Array([1]));
    mocks.parseTransfer.mockReturnValue(transfer);
    mocks.importSession.mockRejectedValue(new Error('network response lost'));
    const runtime = renderHook(useSessionImport, {});
    await choose(runtime);
    await act(async () => { await runtime.result.current.confirm(); });

    expect(runtime.result.current.error).toBe('uncertain');
    expect(runtime.result.current.candidate).toBeUndefined();
    await act(async () => { await runtime.result.current.confirm(); });
    expect(mocks.importSession).toHaveBeenCalledOnce();
  });
});
