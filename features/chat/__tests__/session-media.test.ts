import { describe, expect, it, vi } from 'vitest';

import { collectSessionMedia, sessionMediaImages } from '@/features/chat/model/session-media';
import type { SessionMessageRecord } from '@/shared/presentation/format';

vi.mock('expo-localization', () => ({ getLocales: () => [] }));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => (globalThis.fetch as unknown as (...input: unknown[]) => unknown)(...args) }));

const hash = 'c'.repeat(64);

function userMessage(id: string, created: number, url: string, mime: string, filename: string): SessionMessageRecord {
  return { info: { id, role: 'user', time: { created } }, parts: [{ type: 'file', url, mime, filename }] } as never;
}

function assistantToolMessage(id: string, created: number, url: string, mime: string, filename: string): SessionMessageRecord {
  return {
    info: { id, role: 'assistant', time: { created } },
    parts: [{ type: 'tool', tool: 'read', state: { status: 'completed', input: {}, content: [], attachments: [{ url, mime, filename }] } }],
  } as never;
}

describe('session media index', () => {
  it('keeps only pictures, audio and video in chronological order', () => {
    const items = collectSessionMedia([
      userMessage('m3', 300, 'data:video/mp4;base64,AA==', 'video/mp4', 'clip.mp4'),
      userMessage('m1', 100, 'https://server/a.png', 'image/png', 'a.png'),
      userMessage('m2', 200, 'data:text/plain;base64,aGk=', 'text/plain', 'notes.txt'),
      userMessage('m4', 400, 'data:application/pdf;base64,AA==', 'application/pdf', 'spec.pdf'),
    ]);

    expect(items.map((item) => [item.messageId, item.kind])).toEqual([['m1', 'image'], ['m3', 'video']]);
    expect(items.map((item) => item.createdAt)).toEqual([100, 300]);
  });

  it('dedupes a stored blob across messages and tool results without losing the mentions', () => {
    const items = collectSessionMedia([
      userMessage('user-1', 100, `media:${hash}`, 'image/png', 'shot.png'),
      assistantToolMessage('tool-1', 200, `media:${hash}`, 'image/png', 'shot.png'),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: `media:${hash}`, messageId: 'user-1', role: 'user' });
    expect(items[0]?.duplicates).toEqual([{ messageId: 'tool-1', role: 'assistant', createdAt: 200 }]);
  });

  it('keeps same-URI attachments distinct from blobs and skips empty references', () => {
    const items = collectSessionMedia([
      userMessage('user-1', 100, 'https://server/a.png', 'image/png', 'a.png'),
      assistantToolMessage('tool-1', 200, 'https://server/a.png', 'image/png', 'a.png'),
      { info: { id: 'empty', role: 'assistant', time: { created: 300 } }, parts: [{ type: 'file', url: '', mime: 'image/png' }] } as never,
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]?.duplicates).toHaveLength(1);
  });

  it('filters the viewer pages to images only', () => {
    const items = collectSessionMedia([
      userMessage('m1', 100, 'data:image/png;base64,AA==', 'image/png', 'a.png'),
      userMessage('m2', 200, 'data:audio/wav;base64,AA==', 'audio/wav', 'a.wav'),
    ]);

    expect(sessionMediaImages(items).map((item) => item.kind)).toEqual(['image']);
  });
});
