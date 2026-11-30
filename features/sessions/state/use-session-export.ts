import { useCallback, useState } from 'react';

import { useProjectScope } from '@/runtime/core';
import { exportSessionData, saveSessionExport } from '@/features/sessions/services/session-transfer';

export type SessionExportFailure = 'unavailable' | 'failed';

// Export reads through the active project client and saves the result with the
// existing share/download surface. Nothing is uploaded or retried in the
// background.
export function useSessionExport() {
  const { client, isCurrentClient } = useProjectScope();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<SessionExportFailure>();

  const exportSession = useCallback(async (sessionId: string, title: string | undefined, sanitize: boolean) => {
    if (exporting || !isCurrentClient(client)) {
      setError('unavailable');
      return false;
    }
    setExporting(true);
    setError(undefined);
    try {
      const text = await exportSessionData(client, sessionId, sanitize);
      // The connection may have moved while the server was reading.
      if (!isCurrentClient(client)) {
        setError('unavailable');
        return false;
      }
      await saveSessionExport(title, sanitize, text);
      return true;
    } catch {
      setError('failed');
      return false;
    } finally {
      setExporting(false);
    }
  }, [client, exporting, isCurrentClient]);

  return { error, exporting, exportSession };
}
