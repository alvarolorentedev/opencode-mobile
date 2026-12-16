// Keep thumbnails near a readable size as the gallery grows.
export function mediaGalleryColumns(width: number): number {
  return Math.max(2, Math.min(5, Math.floor((width + 8) / 112)));
}
