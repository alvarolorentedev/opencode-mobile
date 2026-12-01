import type { ComponentRef, RefObject } from 'react';
import { View } from 'react-native';

export async function captureClientMcpScreenshot(
  _view: RefObject<ComponentRef<typeof View> | null>, _width: number, _height: number, _maxEdge: number,
): Promise<string> {
  throw new Error('Screenshots are unavailable on this platform.');
}
