import type { PluginGuiDialogSpec, PluginGuiToastSpec } from '@/features/extensions/model/plugin-gui-host';

export type PluginGuiToast = {
  id: string;
  spec: PluginGuiToastSpec;
  actions: { label: string; onPress?: () => void; variant?: 'primary' | 'secondary' }[];
  persistent: boolean;
};

type DialogEntry = {
  id: string;
  spec: PluginGuiDialogSpec;
  owner?: string;
  resolve: (value: unknown) => void;
};

type Snapshot = { toasts: PluginGuiToast[]; dialog?: { id: string; spec: PluginGuiDialogSpec } };

const listeners = new Set<() => void>();
let toasts: PluginGuiToast[] = [];
let dialogs: DialogEntry[] = [];
let dialogId = 0;
let snapshot: Snapshot = { toasts };

function publish() {
  snapshot = { toasts, ...(dialogs[0] ? { dialog: { id: dialogs[0].id, spec: dialogs[0].spec } } : {}) };
  for (const listener of listeners) listener();
}

export const pluginGuiUi = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  snapshot: () => snapshot,
  showToast(id: string, spec: PluginGuiToastSpec, actions: PluginGuiToast['actions'] = []) {
    if (!spec || typeof spec.title !== 'string') return;
    const toast: PluginGuiToast = { id, spec, actions, persistent: Boolean(spec.persistent) };
    toasts = [...toasts.filter((item) => item.id !== id), toast].slice(-4);
    publish();
  },
  updateToast(id: string, spec: PluginGuiToastSpec, actions: PluginGuiToast['actions'] = []) {
    const existing = toasts.find((item) => item.id === id);
    if (!existing) { pluginGuiUi.showToast(id, spec, actions); return; }
    toasts = toasts.map((item) => item.id === id ? { ...item, spec, actions, persistent: Boolean(spec.persistent) } : item);
    publish();
  },
  dismissToast(id: string) {
    if (!toasts.some((item) => item.id === id)) return;
    toasts = toasts.filter((item) => item.id !== id);
    publish();
  },
  clearToasts() { toasts = []; publish(); },
  requestDialog(spec: PluginGuiDialogSpec, owner?: string) {
    return new Promise<unknown>((resolve) => {
      dialogs = [...dialogs, { id: `dialog-${++dialogId}`, spec, owner, resolve }];
      publish();
    });
  },
  cancelOwner(owner: string) {
    const cancelled = dialogs.filter((entry) => entry.owner === owner);
    if (!cancelled.length) return;
    dialogs = dialogs.filter((entry) => entry.owner !== owner);
    publish();
    for (const entry of cancelled) entry.resolve(entry.spec.kind === 'confirm' ? false : entry.spec.kind === 'alert' ? undefined : null);
  },
  resolveDialog(id: string, value: unknown) {
    const entry = dialogs.find((item) => item.id === id);
    if (!entry) return;
    dialogs = dialogs.filter((item) => item.id !== id);
    publish();
    entry.resolve(value);
  },
  cancelAllDialogs() {
    const pending = dialogs;
    dialogs = [];
    publish();
    for (const entry of pending) entry.resolve(entry.spec.kind === 'confirm' ? false : entry.spec.kind === 'alert' ? undefined : null);
  },
  dispose() {
    toasts = [];
    dialogs = [];
    publish();
  },
};
