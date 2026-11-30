import { base64 } from '@scure/base';
import { File } from 'expo-file-system';
import { ImageManipulator, manipulateAsync, SaveFormat } from 'expo-image-manipulator';

import { annotatedFileName } from '@/features/sharing/model/image-annotation';
import { prepareAttachmentBytes } from '@/shared/platform/attachments';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';

export type AnnotationSource = {
  uri: string;
  width: number;
  height: number;
  release: () => void;
};

function assertActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Annotation export canceled.');
}

function cacheRelease(uri: string) {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const file = new File(uri);
    if (file.exists) file.delete();
  };
}

// Decode no larger than the final SVG surface and bake EXIF orientation into
// the pixels before react-native-svg sees the photograph. Both native
// manipulator implementations honor maxWidth/maxHeight while decoding.
export async function prepareAnnotationSource(uri: string, width: number, height: number, signal?: AbortSignal): Promise<AnnotationSource> {
  assertActive(signal);
  const context = ImageManipulator.manipulate(uri, { maxWidth: width, maxHeight: height });
  let image: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
  try {
    image = await context.renderAsync();
    assertActive(signal);
    const saved = await image.saveAsync({ format: SaveFormat.PNG, compress: 1 });
    if (signal?.aborted) {
      cacheRelease(saved.uri)();
      throw new Error('Annotation export canceled.');
    }
    return { uri: saved.uri, width: saved.width, height: saved.height, release: cacheRelease(saved.uri) };
  } finally {
    image?.release();
    context.release();
  }
}

// The SVG renderer already produced the bounded pixel dimensions. This step
// only encodes the composed bitmap as the final JPEG attachment.
export async function encodeAnnotatedJpeg(encodedPng: string, filename: string | undefined, signal?: AbortSignal): Promise<PromptAttachment> {
  assertActive(signal);
  const bytes = base64.decode(encodedPng);
  assertActive(signal);
  const file = await prepareAttachmentBytes(bytes, 'image/png', 'annotation.png', signal);
  try {
    const jpeg = await manipulateAsync(file.uri, [], { compress: 0.8, format: SaveFormat.JPEG, base64: true });
    assertActive(signal);
    if (!jpeg.base64) throw new Error('Annotation export produced no image.');
    return {
      uri: `data:image/jpeg;base64,${jpeg.base64}`,
      mime: 'image/jpeg',
      filename: annotatedFileName(filename),
      width: jpeg.width,
      height: jpeg.height,
    };
  } finally {
    file.release();
  }
}
