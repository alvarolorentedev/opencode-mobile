import { describe, expect, it } from 'vitest';

import { artifactEntryKind, artifactProviderLabel, externalArtifactUrl } from '@/features/sessions/model/artifact-open';

describe('artifact open policy', () => {
  it('treats every absolute HTTP(S) provider URL as an untrusted external destination', () => {
    // The upstream ArtifactInfo contract has no provider-origin ownership
    // field. Same-origin URLs are not magically trusted either.
    expect(externalArtifactUrl('https://files.example.net/view/art_1')).toBe('https://files.example.net/view/art_1');
    expect(externalArtifactUrl('http://192.168.1.20:8080/art')).toBe('http://192.168.1.20:8080/art');
    expect(externalArtifactUrl('https://code.example.com/api/experimental/artifacts/art_1/view/'))
      .toBe('https://code.example.com/api/experimental/artifacts/art_1/view/');
  });

  it('rejects relative, credentialed and non-HTTP links', () => {
    expect(externalArtifactUrl('/api/experimental/artifacts/art_1/view/')).toBeUndefined();
    expect(externalArtifactUrl('javascript:alert(1)')).toBeUndefined();
    expect(externalArtifactUrl('file:///etc/passwd')).toBeUndefined();
    expect(externalArtifactUrl('data:text/html,<script>1</script>')).toBeUndefined();
    expect(externalArtifactUrl('https://user:pass@files.example.net/art')).toBeUndefined();
    expect(externalArtifactUrl('https://files.example.net/%E0%A4%A')).toBeUndefined();
    expect(externalArtifactUrl(undefined)).toBeUndefined();
    expect(externalArtifactUrl('not a url')).toBeUndefined();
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
