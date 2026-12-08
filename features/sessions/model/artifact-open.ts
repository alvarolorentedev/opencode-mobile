export type ArtifactEntryKind = 'html' | 'markdown' | 'text' | 'other';

export function artifactEntryKind(entry: string): ArtifactEntryKind {
  const lower = entry.split('?')[0]?.toLowerCase() ?? '';
  if (/\.(html?|xhtml)$/.test(lower)) return 'html';
  if (/\.(md|markdown)$/.test(lower)) return 'markdown';
  if (/\.(txt|css|js|mjs|cjs|json|xml|svg|csv|yml|yaml)$/.test(lower)) return 'text';
  return 'other';
}

// ArtifactInfo.url is an opaque provider result. The upstream contract has no
// provider-origin or ownership field, so the app cannot establish that a URL
// belongs to its provider. Absolute HTTP(S) links are therefore treated as
// untrusted external destinations and opened without connection credentials.
export function externalArtifactUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return undefined;
    if (target.username || target.password) return undefined;
    try {
      decodeURIComponent(target.pathname);
    } catch {
      return undefined;
    }
    return target.toString();
  } catch {
    return undefined;
  }
}

export function artifactProviderLabel(provider: string, localLabel: string) {
  return provider === 'local' ? localLabel : provider;
}
