import { lazy } from 'react';

// The editor owns the SVG renderer and the image export path. Loading it on
// demand keeps the composer, pending prompts and startup free of that graph.
export const ImageAnnotationEditor = lazy(async () => {
  const { ImageAnnotationEditor: Editor } = await import('./image-annotation-editor');
  return { default: Editor };
});
