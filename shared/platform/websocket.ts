import { Platform } from 'react-native';

export type OpenCodeWebSocketOptions = {
  headers?: Record<string, string>;
  rejectRedirects?: boolean;
};

// React Native accepts upgrade headers and redirect policy as its third
// constructor argument; browser WebSocket cannot set either option.
export function openOpenCodeWebSocket(url: string, options: OpenCodeWebSocketOptions = {}) {
  if (Platform.OS === 'web') return new WebSocket(url);
  const NativeSocket = WebSocket as unknown as {
    new(url: string, protocols: undefined, options: { headers: Record<string, string>; redirect?: 'error' }): WebSocket;
  };
  return new NativeSocket(url, undefined, {
    headers: options.headers ?? {},
    ...(options.rejectRedirects ? { redirect: 'error' as const } : {}),
  });
}
