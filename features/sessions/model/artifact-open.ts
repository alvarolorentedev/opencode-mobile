import { normalizeServerUrl } from '@/shared/contracts/server-url';

export type ArtifactEntryKind = 'html' | 'markdown' | 'text' | 'other';

export function artifactEntryKind(entry: string): ArtifactEntryKind {
  const lower = entry.split('?')[0]?.toLowerCase() ?? '';
  if (/\.(html?|xhtml)$/.test(lower)) return 'html';
  if (/\.(md|markdown)$/.test(lower)) return 'markdown';
  if (/\.(txt|css|js|mjs|cjs|json|xml|svg|csv|yml|yaml)$/.test(lower)) return 'text';
  return 'other';
}

// Only an explicit, well-formed HTTP(S) link on a provider's own origin leaves
// the app. The connected server's origin is excluded: opening it outside the
// app would drop the connection's credentials and fail, and the app must never
// forward them to a browser hand-off.
export function externalArtifactUrl(url: string | undefined, serverUrl: string): string | undefined {
  if (!url) return undefined;
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return undefined;
    if (target.origin === normalizeServerUrl(serverUrl).origin) return undefined;
    return target.toString();
  } catch {
    return undefined;
  }
}

export function artifactProviderLabel(provider: string, localLabel: string) {
  return provider === 'local' ? localLabel : provider;
}
