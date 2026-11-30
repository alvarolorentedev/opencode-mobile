import { describe, expect, it } from 'vitest';

import { attachmentPart, liveAttachment, promptAttachment } from '@/features/chat/model/prompt-attachment';

const part = { type: 'file' as const, url: `media:${'a'.repeat(64)}`, mime: 'image/png', filename: 'shot.png', bytes: 1234, width: 640, height: 480 };

describe('prompt attachment metadata', () => {
  it('preserves stored-media facts through local recovery and live transcript mapping', () => {
    const attachment = promptAttachment(part);
    expect(attachment).toEqual({ uri: part.url, mime: part.mime, filename: part.filename, bytes: 1234, width: 640, height: 480 });
    expect(attachmentPart(attachment)).toEqual(part);
    expect(liveAttachment(attachment)).toEqual({ url: part.url, mime: part.mime, filename: part.filename, bytes: 1234, width: 640, height: 480 });
  });

  it('does not invent missing metadata', () => {
    const attachment = promptAttachment({ type: 'file', url: 'data:text/plain;base64,aGk=', mime: 'text/plain' });
    expect(attachment).toEqual({ uri: 'data:text/plain;base64,aGk=', mime: 'text/plain', filename: undefined });
    expect(attachmentPart(attachment)).toEqual({ type: 'file', url: attachment.uri, mime: 'text/plain', filename: undefined });
  });
});
