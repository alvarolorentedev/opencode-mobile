import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeAnnotatedJpeg, prepareAnnotationSource } from '@/features/sharing/services/image-annotation-export';

const native = vi.hoisted(() => ({
  files: new Map<string, { exists: boolean; delete: () => void }>(),
  manipulate: vi.fn(),
  manipulateAsync: vi.fn(),
  prepare: vi.fn(),
}));

vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    get exists() { return native.files.get(this.uri)?.exists ?? false; }
    delete() { native.files.get(this.uri)?.delete(); }
  },
}));
vi.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: native.manipulate },
  manipulateAsync: native.manipulateAsync,
  SaveFormat: { PNG: 'png', JPEG: 'jpeg' },
}));
vi.mock('@/shared/platform/attachments', () => ({ prepareAttachmentBytes: native.prepare }));

function sourceContext(result = { uri: 'file:///cache/normalized.png', width: 2048, height: 1024 }) {
  const image = { ...result, saveAsync: vi.fn(async () => result), release: vi.fn() };
  const context = { renderAsync: vi.fn(async () => image), release: vi.fn() };
  native.manipulate.mockReturnValue(context);
  return { context, image, result };
}

beforeEach(() => {
  vi.clearAllMocks();
  native.files.clear();
  native.prepare.mockImplementation(async () => ({ uri: 'file:///cache/annotation.png', release: vi.fn() }));
});

describe('annotation source preparation', () => {
  it('bounds decoding, bakes orientation through the manipulator and releases native refs', async () => {
    const { context, image, result } = sourceContext();
    native.files.set(result.uri, { exists: true, delete: vi.fn() });

    const source = await prepareAnnotationSource('file:///cache/photo.jpg', 2048, 2048);

    expect(native.manipulate).toHaveBeenCalledWith('file:///cache/photo.jpg', { maxWidth: 2048, maxHeight: 2048 });
    expect(image.saveAsync).toHaveBeenCalledWith({ format: 'png', compress: 1 });
    expect(source).toMatchObject({ uri: result.uri, width: 2048, height: 1024 });
    source.release();
    source.release();
    expect(native.files.get(result.uri)?.delete).toHaveBeenCalledOnce();
    expect(image.release).toHaveBeenCalledOnce();
    expect(context.release).toHaveBeenCalledOnce();
  });

  it('removes a normalized file when cancellation arrives after saving', async () => {
    const { result } = sourceContext();
    native.files.set(result.uri, { exists: true, delete: vi.fn() });
    const controller = new AbortController();
    native.manipulate.mockReturnValue({
      renderAsync: vi.fn(async () => ({
        ...result,
        saveAsync: vi.fn(async () => { controller.abort(); return result; }),
        release: vi.fn(),
      })),
      release: vi.fn(),
    });

    await expect(prepareAnnotationSource('file:///cache/photo.jpg', 2048, 2048, controller.signal)).rejects.toThrow('canceled');
    expect(native.files.get(result.uri)?.delete).toHaveBeenCalledOnce();
  });
});

describe('annotation JPEG encoding', () => {
  it('encodes the composed bitmap without resizing it again and preserves output dimensions', async () => {
    native.manipulateAsync.mockResolvedValue({ uri: 'file:///cache/final.jpg', width: 2048, height: 1024, base64: 'anBlZw==' });

    const result = await encodeAnnotatedJpeg('cG5n', 'photo.png');

    expect(native.manipulateAsync).toHaveBeenCalledWith('file:///cache/annotation.png', [], { compress: 0.8, format: 'jpeg', base64: true });
    expect(result).toEqual({ uri: 'data:image/jpeg;base64,anBlZw==', mime: 'image/jpeg', filename: 'photo-annotated.jpg', width: 2048, height: 1024 });
  });

  it('releases the intermediate PNG when encoding fails or is canceled', async () => {
    const release = vi.fn();
    native.prepare.mockResolvedValue({ uri: 'file:///cache/annotation.png', release });
    native.manipulateAsync.mockRejectedValueOnce(new Error('encode failed'));
    await expect(encodeAnnotatedJpeg('cG5n', 'photo.png')).rejects.toThrow('encode failed');
    expect(release).toHaveBeenCalledOnce();

    const controller = new AbortController();
    controller.abort();
    await expect(encodeAnnotatedJpeg('cG5n', 'photo.png', controller.signal)).rejects.toThrow('canceled');
    expect(native.prepare).toHaveBeenCalledOnce();
  });
});
