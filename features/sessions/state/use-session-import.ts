import { useCallback, useState } from 'react';

import { useProjectScope } from '@/runtime/core';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { importSession, parseTransfer, readTransferFile, TransferImportError, type ImportedTransfer, type TransferImportFailure } from '@/features/sessions/services/session-transfer';

export type SessionImportFailure = TransferImportFailure | 'exists' | 'missingParent' | 'invalid' | 'destination' | 'cancelled' | 'failed';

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
  return 'failed';
}

// Reads and validates a chosen file without admitting it. Nothing reaches the
// server until the user confirms, and an uncertain admission is never retried
// automatically: the caller reconciles with the returned session identity.
export function useSessionImport() {
  const { client, directory, isCurrentClient } = useProjectScope();
  const [candidate, setCandidate] = useState<ImportCandidate>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SessionImportFailure>();

  const chooseFile = useCallback(async () => {
    setError(undefined);
    if (!directory) {
      setError('destination');
      return;
    }
    try {
      const picker = await import('expo-document-picker');
      const result = await picker.getDocumentAsync({ type: 'application/json', multiple: false, copyToCacheDirectory: true });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      setBusy(true);
      const bytes = await readTransferFile({ uri: asset.uri, name: asset.name, size: asset.size });
      const transfer = parseTransfer(bytes);
      setCandidate({ transfer, directory, client });
    } catch (cause) {
      setError(classify(cause));
    } finally {
      setBusy(false);
    }
  }, [client, directory]);

  const confirm = useCallback(async () => {
    if (!candidate || busy) return undefined;
    if (!isCurrentClient(candidate.client)) {
      setError('destination');
      return undefined;
    }
    setBusy(true);
    setError(undefined);
    try {
      const info = await importSession(candidate.client, candidate.transfer, candidate.directory);
      setCandidate(undefined);
      return info.id;
    } catch (cause) {
      setError(classify(cause));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [busy, candidate, isCurrentClient]);

  return {
    busy,
    candidate,
    error,
    chooseFile,
    confirm,
    cancel: () => { if (!busy) { setCandidate(undefined); setError(undefined); } },
    dismissError: () => setError(undefined),
  };
}
