import { PixelRatio, View } from 'react-native';
import type { ComponentRef, RefObject } from 'react';

export async function captureClientMcpScreenshot(
  view: RefObject<ComponentRef<typeof View> | null>, width: number, height: number, maxEdge: number,
): Promise<string> {
  const { captureRef } = await import('react-native-view-shot');
  const pixelRatio = PixelRatio.get();
  const scale = Math.min(1, maxEdge / (Math.max(width, height) * pixelRatio));
  const imageWidth = Math.max(1, Math.round(width * pixelRatio * scale));
  const imageHeight = Math.max(1, Math.round(height * pixelRatio * scale));
  return captureRef(view, { format: 'jpg', quality: 0.75, result: 'base64', width: imageWidth, height: imageHeight });
}
