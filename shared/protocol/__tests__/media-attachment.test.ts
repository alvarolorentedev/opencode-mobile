import { describe, expect, it, vi } from 'vitest';

import { prepareAttachment } from '@/shared/protocol/opencode/attachment';

vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));

describe('prompt attachment admission', () => {
  it('passes a stored media reference through instead of reading a local file', async () => {
    const uri = `media:${'b'.repeat(64)}`;

    await expect(prepareAttachment({ uri, mime: 'image/png', filename: 'shot.png' })).resolves.toEqual({
      type: 'file',
      mime: 'image/png',
      filename: 'shot.png',
      url: uri,
    });
  });

  it('keeps data URLs and server URLs as they arrived', async () => {
    await expect(prepareAttachment({ uri: 'data:text/plain;base64,aGVsbG8=', filename: 'notes.txt' }))
      .resolves.toMatchObject({ url: 'data:text/plain;base64,aGVsbG8=', mime: 'application/octet-stream' });
    await expect(prepareAttachment({ uri: 'https://server/files/a.png', mime: 'image/png' }))
      .resolves.toMatchObject({ url: 'https://server/files/a.png' });
  });
});
