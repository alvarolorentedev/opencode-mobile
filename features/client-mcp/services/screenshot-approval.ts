export type ScreenshotApproval = {
  sessionID?: string;
  sessionTitle: string;
};

export function createScreenshotApprovalRequester(publish: (request?: ScreenshotApproval) => void, timeoutMs = 30_000) {
  let pending: { resolve: (approved: boolean) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout>; signal?: AbortSignal; abort?: () => void } | undefined;

  function finish(error?: Error, approved = false) {
    const current = pending;
    if (!current) return;
    pending = undefined;
    clearTimeout(current.timer);
    current.signal?.removeEventListener('abort', current.abort!);
    publish(undefined);
    if (error) current.reject(error);
    else current.resolve(approved);
  }

  return {
    request(input: ScreenshotApproval, signal?: AbortSignal): Promise<boolean> {
      if (pending) return Promise.reject(new Error('Another screenshot approval is already open.'));
      if (signal?.aborted) return Promise.reject(new Error('Screenshot request was cancelled.'));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('Screenshot approval timed out.')), timeoutMs);
        const abort = () => finish(new Error('Screenshot request was cancelled.'));
        pending = { timer, signal, abort, resolve, reject };
        signal?.addEventListener('abort', abort, { once: true });
        publish(input);
      });
    },
    approve() { finish(undefined, true); },
    reject() { finish(new Error('Screenshot was rejected.')); },
    cancel() { finish(new Error('Client MCP connection ended.')); },
    dispose() { finish(new Error('Screenshot approval is no longer available.')); },
  };
}
