import type { ShellOutput } from '@/shared/protocol/opencode/background-work';

export const SHELL_OUTPUT_CHUNK = 32 * 1024;
export const SHELL_OUTPUT_RETAINED = 96 * 1024;

export type ShellOutputReader = (input: { cursor?: number; limit?: number }, signal?: AbortSignal) => Promise<ShellOutput>;
export type ShellOutputWindow = { text: string; from: number; to: number };

// One read for outputs that fit in a chunk; otherwise a bounded tail read at
// the byte cursor reported by the server's total size. Cursors are bytes, not
// string offsets, so multibyte text keeps native semantics.
export async function readShellOutputTail(read: ShellOutputReader, signal?: AbortSignal): Promise<ShellOutputWindow> {
  const head = await read({ cursor: 0, limit: SHELL_OUTPUT_CHUNK }, signal);
  if (!Number.isFinite(head.size) || head.size <= 0) return { text: '', from: 0, to: 0 };
  if (head.size <= SHELL_OUTPUT_CHUNK) return { text: head.output, from: 0, to: head.size };
  const from = Math.max(0, head.size - SHELL_OUTPUT_CHUNK);
  const page = await read({ cursor: from, limit: head.size - from }, signal);
  return { text: page.output, from, to: head.size };
}

export async function readShellOutputEarlier(read: ShellOutputReader, from: number, signal?: AbortSignal): Promise<ShellOutputWindow> {
  const start = Math.max(0, from - SHELL_OUTPUT_CHUNK);
  const page = await read({ cursor: start, limit: from - start }, signal);
  return { text: page.output, from: start, to: from };
}

export function canLoadEarlier(window: Pick<ShellOutputWindow, 'from' | 'to'>) {
  return window.from > 0 && window.to - window.from < SHELL_OUTPUT_RETAINED;
}
