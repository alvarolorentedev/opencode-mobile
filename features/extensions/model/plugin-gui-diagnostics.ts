export type PluginGuiDiagnosticsSnapshot = {
  packageRetrievals: number;
  packageRetrievalMs: number;
  packageCacheHits: number;
  packageCacheEvictions: number;
  packageInflightJoined: number;
  packageRequestsAborted: number;
  moduleCompilations: number;
  moduleCompileMs: number;
  moduleCacheHits: number;
  moduleCacheEvictions: number;
  windowHostsCreated: number;
  windowHostsDisposed: number;
  appHostsCreated: number;
  appHostsDisposed: number;
  sandboxReady: number;
  sandboxSetupMs: number;
  sandboxDisposed: number;
  hostStateMessagesSent: number;
  hostStateMessagesSuppressed: number;
  renderRequests: number;
  renderCommitted: number;
  renderSuppressed: number;
  firstRenders: number;
  firstRenderMs: number;
  rpcRequests: number;
  rpcMs: number;
  maxHandlers: number;
};

const counters: PluginGuiDiagnosticsSnapshot = {
  packageRetrievals: 0,
  packageRetrievalMs: 0,
  packageCacheHits: 0,
  packageCacheEvictions: 0,
  packageInflightJoined: 0,
  packageRequestsAborted: 0,
  moduleCompilations: 0,
  moduleCompileMs: 0,
  moduleCacheHits: 0,
  moduleCacheEvictions: 0,
  windowHostsCreated: 0,
  windowHostsDisposed: 0,
  appHostsCreated: 0,
  appHostsDisposed: 0,
  sandboxReady: 0,
  sandboxSetupMs: 0,
  sandboxDisposed: 0,
  hostStateMessagesSent: 0,
  hostStateMessagesSuppressed: 0,
  renderRequests: 0,
  renderCommitted: 0,
  renderSuppressed: 0,
  firstRenders: 0,
  firstRenderMs: 0,
  rpcRequests: 0,
  rpcMs: 0,
  maxHandlers: 0,
};

export const pluginGuiDiagnostics = {
  increment(field: NumericField, amount = 1) {
    counters[field] += amount;
  },
  observe(field: NumericField, elapsedMs: number) {
    counters[field] += elapsedMs;
  },
  maximize(field: NumericField, value: number) {
    if (value > counters[field]) counters[field] = value;
  },
  snapshot(): PluginGuiDiagnosticsSnapshot {
    return { ...counters };
  },
  reset() {
    for (const key of Object.keys(counters) as NumericField[]) counters[key] = 0;
  },
};

type NumericField = {
  [K in keyof PluginGuiDiagnosticsSnapshot]: PluginGuiDiagnosticsSnapshot[K] extends number ? K : never;
}[keyof PluginGuiDiagnosticsSnapshot];

export function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}
