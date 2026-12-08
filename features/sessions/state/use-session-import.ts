import { useCallback, useRef, useState } from 'react';

import { useProjectScope } from '@/runtime/core';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { importSession, parseTransfer, readTransferFile, TransferImportError, type ImportedTransfer, type TransferImportFailure } from '@/features/sessions/services/session-transfer';

export type SessionImportFailure = TransferImportFailure | 'exists' | 'missingParent' | 'invalid' | 'auth' | 'unsupported' | 'destination' | 'uncertain' | 'cancelled' | 'failed';
export type SessionImportNotice = 'importedElsewhere';

export type ImportCandidate = {
  transfer: ImportedTransfer;
  // Captured with the file so a project switch before confirmation cannot move
  // the destination or admit through a different connection scope.
  directory: string;
  client: ScopedOpencodeClient;
};

function statusOf(error: unknown) {
  return error && typeof error === 'object' && 'status' in error ? Number((error as { status?: number }).status) : undefined;
}

function classify(error: unknown): SessionImportFailure {
  if (error instanceof TransferImportError) return error.reason;
  if (/cancel/i.test(error instanceof Error ? error.message : String(error))) return 'cancelled';
  const status = statusOf(error);
  if (status === 409) return 'exists';
  if (status === 404) return 'missingParent';
  if (status === 400) return 'invalid';
  if (status === 401 || status === 403) return 'auth';
  if (status === 405 || status === 501) return 'unsupported';
  if (status === undefined || status >= 500) return 'uncertain';
  return 'failed';
}

// Reads and validates a chosen file without admitting it. Nothing reaches the
// server until the user confirms, and an uncertain admission is never retried
// automatically: the caller reconciles with the returned session identity.
export function useSessionImport() {
  const { client, directory, isCurrentClient } = useProjectScope();
  const supported = client.__opencode.contract === 'v2';
  const [candidate, setCandidate] = useState<ImportCandidate>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SessionImportFailure>();
  const [notice, setNotice] = useState<SessionImportNotice>();
  const lastImport = useRef<{ sessionId: string; client: ScopedOpencodeClient } | undefined>(undefined);

  const chooseFile = useCallback(async () => {
    if (busy || !supported) return;
    setError(undefined);
    setNotice(undefined);
    if (!directory) {
      setError('destination');
      return;
    }
    const destinationClient = client;
    const destinationDirectory = directory;
    setBusy(true);
    try {
      const picker = await import('expo-document-picker');
      const result = await picker.getDocumentAsync({ type: 'application/json', multiple: false, copyToCacheDirectory: true });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      const bytes = await readTransferFile({ uri: asset.uri, name: asset.name, size: asset.size });
      if (!isCurrentClient(destinationClient)) {
        setError('destination');
        return;
      }
      const transfer = parseTransfer(bytes);
      setCandidate({ transfer, directory: destinationDirectory, client: destinationClient });
    } catch (cause) {
      setError(classify(cause));
    } finally {
      setBusy(false);
    }
  }, [busy, client, directory, isCurrentClient, supported]);

  const confirm = useCallback(async () => {
    if (!candidate || busy) return undefined;
    if (!isCurrentClient(candidate.client)) {
      setError('destination');
      return undefined;
    }
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const info = await importSession(candidate.client, candidate.transfer, candidate.directory);
      lastImport.current = { sessionId: info.id, client: candidate.client };
      setCandidate(undefined);
      if (!isCurrentClient(candidate.client)) {
        // The original server accepted the import. Do not claim it failed and
        // do not navigate through the now-active connection.
        setNotice('importedElsewhere');
        return undefined;
      }
      return info.id;
    } catch (cause) {
      const reason = classify(cause);
      if (reason === 'uncertain') setCandidate(undefined);
      setError(reason);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [busy, candidate, isCurrentClient]);

  const canOpenImportedSession = useCallback((sessionId: string) => {
    const imported = lastImport.current;
    return imported?.sessionId === sessionId && isCurrentClient(imported.client);
  }, [isCurrentClient]);

  return {
    supported,
    busy,
    candidate,
    error,
    notice,
    chooseFile,
    confirm,
    canOpenImportedSession,
    reportDestinationChanged: () => setNotice('importedElsewhere'),
    cancel: () => { if (!busy) { setCandidate(undefined); setError(undefined); setNotice(undefined); } },
    dismissError: () => setError(undefined),
  };
}
