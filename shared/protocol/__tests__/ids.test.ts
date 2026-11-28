import { describe, expect, it, vi } from 'vitest';

import { newMessageId } from '@/shared/protocol/opencode/ids';

vi.mock('expo-crypto', () => ({ getRandomBytes: (count: number) => new Uint8Array(count).fill(7) }));

describe('newMessageId', () => {
  it('uses the server message shape and stays unique within one millisecond', () => {
    const first = newMessageId(1_700_000_000_000);
    const second = newMessageId(1_700_000_000_000);
    expect(first).toMatch(/^msg_[0-9a-f]{12}[0-9A-Za-z]{14}$/);
    expect(second).toMatch(/^msg_[0-9a-f]{12}[0-9A-Za-z]{14}$/);
    expect(first).not.toBe(second);
    expect(first.slice(0, 16) <= second.slice(0, 16)).toBe(true);
  });
});
