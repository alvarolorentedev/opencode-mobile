import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';

import { canLoadEarlier, readShellOutputEarlier, readShellOutputTail, SHELL_OUTPUT_CHUNK, SHELL_OUTPUT_RETAINED } from '@/features/sessions/model/shell-output';

function reader(text: string) {
  const bytes = Buffer.from(text, 'utf8');
  const calls: { cursor?: number; limit?: number }[] = [];
  return {
    calls,
    read: async (input: { cursor?: number; limit?: number }) => {
      calls.push(input);
      const start = input.cursor ?? 0;
      const end = Math.min(bytes.length, start + (input.limit ?? SHELL_OUTPUT_CHUNK));
      return {
        output: bytes.subarray(start, end).toString('utf8'),
        cursor: end,
        size: bytes.length,
        truncated: end < bytes.length,
      };
    },
  };
}

describe('shell output windows', () => {
  for (const size of [0, 1, 100, 10 * 1024, SHELL_OUTPUT_CHUNK]) {
    it(`reads ${size} bytes with one bounded request`, async () => {
      const text = 'x'.repeat(size);
      const { read, calls } = reader(text);
      const window = await readShellOutputTail(read);
      expect(window).toEqual({ text, from: 0, to: size });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toEqual({ cursor: 0, limit: SHELL_OUTPUT_CHUNK });
      expect(canLoadEarlier(window)).toBe(false);
    });
  }

  for (const size of [SHELL_OUTPUT_CHUNK + 1, 50 * 1024]) {
    it(`reads the bounded tail for ${size} bytes`, async () => {
      const text = 'x'.repeat(size);
      const { read, calls } = reader(text);
      const window = await readShellOutputTail(read);
      const from = size - SHELL_OUTPUT_CHUNK;
      expect(window).toEqual({ text: 'x'.repeat(SHELL_OUTPUT_CHUNK), from, to: size });
      expect(calls).toEqual([
        { cursor: 0, limit: SHELL_OUTPUT_CHUNK },
        { cursor: from, limit: SHELL_OUTPUT_CHUNK },
      ]);
      expect(canLoadEarlier(window)).toBe(true);
      expect(canLoadEarlier({ from: 0, to: size })).toBe(false);
    });
  }

  it('uses byte cursors for multibyte text', async () => {
    const text = `a${'é'.repeat(SHELL_OUTPUT_CHUNK / 2 + 10)}`;
    const { read, calls } = reader(text);
    const window = await readShellOutputTail(read);
    const byteSize = Buffer.byteLength(text, 'utf8');
    expect(calls[1].cursor).toBe(byteSize - SHELL_OUTPUT_CHUNK);
    expect(window.from).toBe(byteSize - SHELL_OUTPUT_CHUNK);
    expect(window.to).toBe(byteSize);
    expect(window.text.length).toBeLessThanOrEqual(SHELL_OUTPUT_CHUNK);
  });

  it('loads earlier pages by byte cursor and stops at the retention bound', async () => {
    const text = 'y'.repeat(SHELL_OUTPUT_CHUNK * 4);
    const { read, calls } = reader(text);
    const tail = await readShellOutputTail(read);
    const earlier = await readShellOutputEarlier(read, tail.from);
    expect(earlier).toEqual({ text: 'y'.repeat(SHELL_OUTPUT_CHUNK), from: SHELL_OUTPUT_CHUNK * 2, to: SHELL_OUTPUT_CHUNK * 3 });
    expect(calls.at(-1)).toEqual({ cursor: SHELL_OUTPUT_CHUNK * 2, limit: SHELL_OUTPUT_CHUNK });
    expect(canLoadEarlier({ from: 0, to: SHELL_OUTPUT_RETAINED })).toBe(false);
  });
});
