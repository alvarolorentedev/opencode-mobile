import { describe, expect, it, vi } from 'vitest';

import { artifactEntryKind, artifactProviderLabel, externalArtifactUrl } from '@/features/sessions/model/artifact-open';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));

describe('artifact open policy', () => {
  it('opens only well-formed HTTP(S) links owned by another origin', () => {
    const server = 'https://code.example.com/prefix';

    expect(externalArtifactUrl('https://files.example.net/view/art_1', server)).toBe('https://files.example.net/view/art_1');
    expect(externalArtifactUrl('http://192.168.1.20:8080/art', server)).toBe('http://192.168.1.20:8080/art');
    // The connected server would need this app's credentials, so a browser
    // hand-off cannot work and must not receive them.
    expect(externalArtifactUrl('https://code.example.com/api/experimental/artifacts/art_1/view/', server)).toBeUndefined();
    expect(externalArtifactUrl('/api/experimental/artifacts/art_1/view/', server)).toBeUndefined();
    expect(externalArtifactUrl('javascript:alert(1)', server)).toBeUndefined();
    expect(externalArtifactUrl('file:///etc/passwd', server)).toBeUndefined();
    expect(externalArtifactUrl('data:text/html,<script>1</script>', server)).toBeUndefined();
    expect(externalArtifactUrl(undefined, server)).toBeUndefined();
    expect(externalArtifactUrl('not a url', server)).toBeUndefined();
  });

  it('classifies entries without rendering them', () => {
    expect(artifactEntryKind('index.html')).toBe('html');
    expect(artifactEntryKind('docs/report.HTM?x=1')).toBe('html');
    expect(artifactEntryKind('README.md')).toBe('markdown');
    expect(artifactEntryKind('app.js')).toBe('text');
    expect(artifactEntryKind('archive.zip')).toBe('other');
  });

  it('names the built-in provider without a second request', () => {
    expect(artifactProviderLabel('local', 'Local')).toBe('Local');
    expect(artifactProviderLabel('acme', 'Local')).toBe('acme');
  });
});
