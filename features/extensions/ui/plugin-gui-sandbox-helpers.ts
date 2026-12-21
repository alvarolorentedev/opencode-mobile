/** Self-contained helpers bundled into the generated sandbox iframe artifact. */

export function createHandlerRegistry(maxHandlers = 512) {
  let nextHandlerId = 0;
  const handlers = new Map<number, (...args: unknown[]) => unknown>();
  const functionIds = new WeakMap<Function, number>();
  const editorIds = new Set<number>();
  function prune() {
    while (handlers.size > maxHandlers) {
      let removed = false;
      for (const key of handlers.keys()) {
        if (editorIds.has(key)) continue;
        handlers.delete(key);
        removed = true;
        break;
      }
      if (!removed) break;
    }
  }
  return {
    handlers,
    add(value: Function) {
      const existing = functionIds.get(value);
      if (existing !== undefined && handlers.get(existing) === value) return existing;
      const id = ++nextHandlerId;
      handlers.set(id, value as (...args: unknown[]) => unknown);
      functionIds.set(value, id);
      prune();
      return id;
    },
    nextId() { return ++nextHandlerId; },
    markEditor(id: number) {
      editorIds.add(id);
      prune();
    },
    clear() {
      handlers.clear();
      editorIds.clear();
    },
    size() { return handlers.size; },
  };
}

export function createMemoCache(maxEntries = 256) {
  const store = new Map<string, { version: unknown; node: unknown }>();
  return {
    getOrBuild(key: string, version: unknown, build: () => unknown) {
      const cached = store.get(key);
      if (cached && Object.is(cached.version, version)) {
        store.delete(key);
        store.set(key, cached);
        return cached.node;
      }
      const built = build();
      store.delete(key);
      store.set(key, { version, node: built });
      while (store.size > maxEntries) {
        const oldest = store.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        store.delete(oldest);
      }
      return built;
    },
    clear() { store.clear(); },
  };
}

export function normalizeModulePath(base: string, request: string, fail: (code: string, message: string) => never) {
  const parts = (base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '').split('/');
  parts.pop();
  for (const part of request.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) fail('unsupported-component', `The plugin imports a path outside its package: ${request}`);
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

export function findPluginModule(modules: Record<string, string>, path: string) {
  const stem = path.replace(/\.(js|jsx|cjs|mjs)$/i, '');
  const candidates = [
    path,
    `${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${stem}.jsx`, `${stem}.cjs`, `${stem}.mjs`,
    `${path}.ts`, `${path}.tsx`, `${path}.js`, `${path}.jsx`, `${path}.cjs`, `${path}.mjs`,
    `${path}/index.ts`, `${path}/index.tsx`, `${path}/index.js`, `${path}/index.jsx`, `${path}/index.cjs`, `${path}/index.mjs`,
  ];
  return candidates.find((candidate) => Object.prototype.hasOwnProperty.call(modules, candidate));
}

const UPSTREAM_TRANSFERRED = /\.(js|jsx|ts|tsx|json|html|css|wgsl)$/i;

export function missingImportDetails(revision: string | undefined, from: string, request: string, resolved?: string) {
  const extension = request.toLowerCase().match(/\.[^./\\]+$/)?.[0] ?? '';
  const extensionExcluded = extension !== '' && !UPSTREAM_TRANSFERRED.test(extension);
  const pluginRevision = revision ?? '';
  const importPath = resolved ? `"${resolved}" from "${from}"` : `"${request}" from "${from}"`;
  const message = `Plugin module ${importPath} requested "${request}" which is missing from the transferred package`
    + `${pluginRevision ? ` (plugin revision ${pluginRevision})` : ''}. `
    + (extensionExcluded
      ? `OpenCode 2.6.6 plugin GUI file transfer excludes "${extension}" files.`
      : 'The file is not part of the plugin package.');
  return {
    message,
    details: {
      missingImport: {
        importingModule: from,
        requestedPath: request,
        ...(pluginRevision ? { pluginRevision } : {}),
        extensionExcluded,
      },
    },
  };
}

export function createSandboxTask(deps: {
  scheduleTimeout: (callback: () => unknown, delay: number) => number;
  clearTimer: (id: number) => void;
  report: (error: unknown) => void;
  isDisposed: () => boolean;
}) {
  const task = {
    spawn(callback: (...args: unknown[]) => unknown, ...args: unknown[]) {
      task.defer(callback, ...args);
      return { cancel() {} };
    },
    defer(callback: (...args: unknown[]) => unknown, ...args: unknown[]) {
      const entry = { cancelled: false, cancel() { entry.cancelled = true; } };
      Promise.resolve().then(() => { if (!entry.cancelled && !deps.isDisposed()) return callback(...args); }).catch((error) => deps.report(error));
      return entry;
    },
    delay(seconds: number, callback: (...args: unknown[]) => unknown, ...args: unknown[]) {
      const id = deps.scheduleTimeout(() => Promise.resolve(callback(...args)).catch((error) => deps.report(error)), Math.max(0, Number(seconds) || 0) * 1000);
      return { cancel: () => deps.clearTimer(id) };
    },
    wait(seconds = 0) {
      return new Promise<number>((resolve) => deps.scheduleTimeout(() => resolve(Math.max(0, Number(seconds) || 0)), Math.max(0, Number(seconds) || 0) * 1000));
    },
  };
  return task;
}
