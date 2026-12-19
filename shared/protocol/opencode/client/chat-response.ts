// A 10 MiB inline attachment grows to about 13.4 MiB in JSON. Leave room
// for one such attachment and its message while keeping each read well below
// the Java heap available on Android.
const CHAT_RESPONSE_LIMIT = 16 * 1024 * 1024;

class ChatResponseTooLarge extends Error {
  constructor() {
    super('OpenCode chat response exceeded the byte limit.');
  }
}

export function isChatResponseTooLarge(error: unknown) {
  // The V2 SDK wraps response.text() failures in a transport error.
  return error instanceof ChatResponseTooLarge
    || (error instanceof Error && error.cause instanceof ChatResponseTooLarge);
}

async function readText(response: Response, signal?: AbortSignal | null) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    if (Number(response.headers.get('content-length')) > CHAT_RESPONSE_LIMIT) throw new ChatResponseTooLarge();

    const decoder = new TextDecoder();
    const chunks: string[] = [];
    let bytes = 0;
    while (!signal?.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > CHAT_RESPONSE_LIMIT) throw new ChatResponseTooLarge();
      chunks.push(decoder.decode(value, { stream: true }));
    }
    if (signal?.aborted) throw new Error('OpenCode read canceled.');
    chunks.push(decoder.decode());
    return chunks.join('');
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

export function boundChatResponse(response: Response, signal?: AbortSignal | null): Response {
  return new Proxy(response, {
    get(target, property) {
      if (property === 'text') return () => readText(target, signal);
      if (property === 'clone') return () => boundChatResponse(target.clone(), signal);
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
