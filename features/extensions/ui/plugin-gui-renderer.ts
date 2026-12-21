import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { PluginGuiError, type PluginGuiTheme } from '@/features/extensions/model/plugin-gui';
import { pluginGuiDiagnostics } from '@/features/extensions/model/plugin-gui-diagnostics';
import { renderGuiTree } from '@/features/extensions/ui/plugin-gui-renderer-node';
import type { SendEvent } from '@/features/extensions/ui/plugin-gui-renderer-style';

type MountedRender = { root: Root };
const roots = new WeakMap<HTMLElement, MountedRender>();

/**
 * Reconciles the validated declarative tree through React DOM. The existing
 * elements, focus, selection, scroll position and event handlers are preserved
 * across updates; an invalid tree throws before the committed UI is touched.
 */
export function renderPluginGui(
  container: HTMLElement,
  tree: unknown,
  theme: PluginGuiTheme,
  send: SendEvent,
): void {
  let element;
  try {
    element = renderGuiTree(tree, theme, send);
  } catch (cause) {
    if (cause instanceof PluginGuiError) throw cause;
    throw new PluginGuiError('unsupported-component', cause instanceof Error ? cause.message : String(cause));
  }
  let mounted = roots.get(container);
  if (!mounted) {
    mounted = { root: createRoot(container) };
    roots.set(container, mounted);
  }
  flushSync(() => {
    mounted!.root.render(element);
  });
  pluginGuiDiagnostics.increment('renderCommitted');
}

/** Unmounts React and releases its delegated listeners for a disposed host. */
export function unmountPluginGui(container: HTMLElement): void {
  const mounted = roots.get(container);
  if (!mounted) return;
  roots.delete(container);
  mounted.root.unmount();
}
