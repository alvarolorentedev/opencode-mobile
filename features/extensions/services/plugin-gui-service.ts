import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { PluginGuiBundle } from '@/features/extensions/model/plugin-gui';

const MAX_GUI_BYTES = 8_000_000;

function errorStatus(error: unknown) {
  const record = error as { status?: unknown; cause?: { status?: unknown } } | undefined;
  const status = record?.status ?? record?.cause?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Reads one plugin's prebuilt GUI bundle through the scoped SDK client. */
export async function readPluginGui(
  client: ScopedOpencodeClient,
  id: string,
  signal?: AbortSignal,
): Promise<PluginGuiBundle> {
  try {
    const { data } = await client.api!.plugin.gui({
      id,
      ...(client.__opencode.directory ? { location: { directory: client.__opencode.directory } } : {}),
    }, { signal });

    // The SDK type is not trusted at runtime: a plugin host evaluates this code.
    if (!data || typeof data !== 'object') {
      throw new Error('The server returned an empty plugin GUI bundle.');
    }
    const code = data.code;
    if (typeof code !== 'string' || !code.trim()) {
      throw new Error('The server returned an empty plugin GUI bundle.');
    }
    if (code.length > MAX_GUI_BYTES) {
      throw new Error('This plugin GUI is too large for the mobile host.');
    }

    return {
      code,
      revision: typeof data.revision === 'string' ? data.revision : '',
      options: data.options && typeof data.options === 'object' ? data.options : {},
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    const status = errorStatus(error);
    if (status) throw new Error(`Could not read the plugin GUI (${status}).`);
    throw error;
  }
}
