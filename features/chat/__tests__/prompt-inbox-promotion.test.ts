import { describe, expect, it, vi } from 'vitest';

import { promoteQueuedPrompt } from '../services/prompt-inbox-promotion';

function client(overrides: {
  promote?: () => Promise<void>;
  listAll?: () => Promise<unknown[]>;
  get?: () => Promise<unknown>;
} = {}) {
  return {
    promptInbox: {
      promote: vi.fn(overrides.promote ?? (async () => {})),
      listAll: vi.fn(overrides.listAll ?? (async () => [])),
    },
    api: { session: { message: { get: vi.fn(overrides.get ?? (async () => ({ data: {} }))) } } },
  } as never;
}

describe('prompt promotion reconciliation', () => {
  it('recognizes an already-steering item', async () => {
    const fake = client({ listAll: async () => [{ id: 'p1', type: 'user', delivery: 'steer', sessionID: 's1', time: { created: 1 }, payload: { text: 'x' } }] });
    await expect(promoteQueuedPrompt({ client: fake, sessionId: 's1', promptId: 'p1' })).resolves.toBe('steered');
  });

  it('keeps a still-queued item distinct from success after 409', async () => {
    const fake = client({
      promote: async () => { throw Object.assign(new Error('conflict'), { status: 409 }); },
      listAll: async () => [{ id: 'p1', type: 'user', delivery: 'queue', sessionID: 's1', time: { created: 1 }, payload: { text: 'x' } }],
    });
    await expect(promoteQueuedPrompt({ client: fake, sessionId: 's1', promptId: 'p1' })).resolves.toBe('queued');
  });

  it('recognizes delivery and cancellation through the targeted message read', async () => {
    const delivered = client({ listAll: async () => [] });
    await expect(promoteQueuedPrompt({ client: delivered, sessionId: 's1', promptId: 'p1' })).resolves.toBe('delivered');

    const cancelled = client({
      promote: async () => { throw Object.assign(new Error('conflict'), { status: 409 }); },
      listAll: async () => [],
      get: async () => { throw Object.assign(new Error('gone'), { status: 404 }); },
    });
    await expect(promoteQueuedPrompt({ client: cancelled, sessionId: 's1', promptId: 'p1' })).resolves.toBe('cancelled');

    const alreadyGone = client({
      promote: async () => { throw Object.assign(new Error('gone'), { status: 404 }); },
      listAll: async () => [],
      get: async () => { throw Object.assign(new Error('gone'), { status: 404 }); },
    });
    await expect(promoteQueuedPrompt({ client: alreadyGone, sessionId: 's1', promptId: 'p1' })).resolves.toBe('cancelled');
  });

  it('does not guess when the authoritative reads fail', async () => {
    const fake = client({
      listAll: async () => { throw new Error('offline'); },
    });
    await expect(promoteQueuedPrompt({ client: fake, sessionId: 's1', promptId: 'p1' })).resolves.toBe('unresolved');

    const missing = client({
      promote: async () => { throw new Error('timed out'); },
      listAll: async () => [],
      get: async () => { throw new Error('read failed'); },
    });
    await expect(promoteQueuedPrompt({ client: missing, sessionId: 's1', promptId: 'p1' })).resolves.toBe('unresolved');
  });

  it('rethrows definite non-conflict failures', async () => {
    const fake = client({
      promote: async () => { throw Object.assign(new Error('bad request'), { status: 400 }); },
    });
    await expect(promoteQueuedPrompt({ client: fake, sessionId: 's1', promptId: 'p1' })).rejects.toThrow('bad request');
  });
});
