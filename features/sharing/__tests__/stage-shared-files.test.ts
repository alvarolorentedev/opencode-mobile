import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stageSharedFiles } from '@/features/sharing/services/stage-shared-files';
import { pinStagedAttachments, registerStagedAttachments, releaseUnusedStagedAttachments } from '@/shared/platform/staged-attachments';

const fakeFs = vi.hoisted(() => {
  const files = new Map<string, string>();
  class FakeFile {
    uri: string;
    constructor(...parts: (string | { uri: string } | FakeFile)[]) {
      const [first, ...rest] = parts.map((part) => typeof part === 'string' ? part : part.uri);
      this.uri = rest.length ? `${String(first).replace(/\/+$/, '')}/${rest.join('/')}` : String(first);
    }
    get exists() { return files.has(this.uri); }
    async copy(destination: FakeFile) {
      const data = files.get(this.uri);
      if (data === undefined) throw new Error('ENOENT');
      files.set(destination.uri, data);
    }
    delete() { if (!files.delete(this.uri)) throw new Error('ENOENT'); }
  }
  return { files, File: FakeFile, Paths: { cache: { uri: 'file:///cache' } } };
});

vi.mock('expo-file-system', () => ({ File: fakeFs.File, Paths: fakeFs.Paths }));

beforeEach(() => fakeFs.files.clear());
afterEach(() => { releaseUnusedStagedAttachments(new Set()); fakeFs.files.clear(); });

describe('staged shared files', () => {
  it('copies file attachments into app cache and leaves remote references alone', async () => {
    fakeFs.files.set('file:///shared%20cache/photo%201.png', 'png');
    const original = {
      attachments: [
        { uri: 'file:///shared%20cache/photo%201.png', mime: 'image/png', filename: 'photo 1.png' },
        { uri: 'https://example.test/image.png', mime: 'image/png', filename: 'remote.png' },
      ],
      skipped: [],
    };
    const staged = await stageSharedFiles(original);
    expect(staged.payload.attachments[0].uri).toMatch(/^file:\/\/\/cache\/shared-\d+-\d+-photo_1\.png$/);
    expect(staged.payload.attachments[0]).toMatchObject({ mime: 'image/png', filename: 'photo 1.png' });
    expect(staged.payload.attachments[1]).toEqual(original.attachments[1]);
    expect(fakeFs.files.get(staged.payload.attachments[0].uri)).toBe('png');
    staged.cleanup();
    expect(fakeFs.files.has(staged.payload.attachments[0].uri)).toBe(false);
  });

  it('reports unreadable files as skipped without blocking other attachments', async () => {
    fakeFs.files.set('file:///cache/good.txt', 'ok');
    const staged = await stageSharedFiles({
      attachments: [
        { uri: 'file:///cache/missing.png', mime: 'image/png', filename: 'missing.png' },
        { uri: 'file:///cache/good.txt', mime: 'text/plain', filename: 'good.txt' },
      ],
      skipped: ['already-rejected.zip'],
    });
    expect(staged.payload.skipped).toEqual(['already-rejected.zip', 'missing.png']);
    expect(staged.payload.attachments).toHaveLength(1);
    expect(staged.payload.attachments[0].filename).toBe('good.txt');
    expect(fakeFs.files.get(staged.payload.attachments[0].uri)).toBe('ok');
    staged.cleanup();
  });

  it('shares one staged copy between duplicate references to the same source file', async () => {
    fakeFs.files.set('file:///cache/same.png', 'png');
    const attachment = { uri: 'file:///cache/same.png', mime: 'image/png', filename: 'same.png' };
    const staged = await stageSharedFiles({ attachments: [attachment, { ...attachment }], skipped: [] });
    expect(staged.payload.attachments).toHaveLength(2);
    expect(staged.payload.attachments[1].uri).toBe(staged.payload.attachments[0].uri);
    staged.cleanup();
    expect(fakeFs.files.has(staged.payload.attachments[0].uri)).toBe(false);
  });

  it('does no filesystem work when a share has no files', async () => {
    const payload = { text: 'hello', attachments: [], skipped: [] };
    const staged = await stageSharedFiles(payload);
    expect(staged.payload).toBe(payload);
    staged.cleanup();
    expect(fakeFs.files.size).toBe(0);
  });

  it('keeps handed-off copies until unreferenced and pins them while submission holds them', async () => {
    fakeFs.files.set('file:///cache/photo.png', 'png');
    const staged = await stageSharedFiles({
      attachments: [{ uri: 'file:///cache/photo.png', mime: 'image/png', filename: 'photo.png' }],
      skipped: [],
    });
    const uri = staged.payload.attachments[0].uri;
    staged.handoff();
    staged.cleanup();
    expect(fakeFs.files.has(uri)).toBe(true);

    releaseUnusedStagedAttachments(new Set([uri]));
    expect(fakeFs.files.has(uri)).toBe(true);

    const unpin = pinStagedAttachments([{ uri }]);
    releaseUnusedStagedAttachments(new Set());
    expect(fakeFs.files.has(uri)).toBe(true);
    unpin();
    releaseUnusedStagedAttachments(new Set());
    expect(fakeFs.files.has(uri)).toBe(false);
  });

  it('never deletes an unregistered ordinary attachment', () => {
    fakeFs.files.set('file:///cache/ImagePicker/photo.jpg', 'jpg');
    registerStagedAttachments([]);
    releaseUnusedStagedAttachments(new Set());
    expect(fakeFs.files.has('file:///cache/ImagePicker/photo.jpg')).toBe(true);
  });
});
