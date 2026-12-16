import { describe, expect, it } from 'vitest';
import { mediaGalleryColumns } from '@/features/chat/model/media-gallery-columns';

describe('media gallery columns', () => {
  it('keeps single tiles at grid width and adapts to larger screens', () => {
    expect(mediaGalleryColumns(220)).toBe(2);
    expect(mediaGalleryColumns(360)).toBe(3);
    expect(mediaGalleryColumns(500)).toBe(4);
    expect(mediaGalleryColumns(900)).toBe(5);
  });
});
