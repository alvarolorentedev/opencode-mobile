import { createContext, useContext } from 'react';

// Attachment previews and the session gallery receive only this seam: a read
// for native `media:<hash>` refs and a same-origin transport for server-hosted
// attachment URLs. Both come from the active connection; without a provider,
// previews keep the credential-free default behavior.
export type MediaSource = {
  readMedia?: (hash: string, signal?: AbortSignal) => Promise<Uint8Array>;
  transport?: (uri: string, signal?: AbortSignal) => Promise<Response>;
};

export const MediaSourceContext = createContext<MediaSource>({});

export function useMediaSource(): MediaSource {
  return useContext(MediaSourceContext);
}
