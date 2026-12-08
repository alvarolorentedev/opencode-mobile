import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { nextSeenKey, resolveUnreadBoundary } from '../model/unread-divider';

function row(key: string, role: 'user' | 'assistant' = 'assistant') {
  return { key, type: 'message', entry: { id: key, role, text: key, createdAt: 1, details: [] } } as never;
}

describe('unread divider', () => {
  it('places the divider before the first non-user row after the seen row', () => {
    const rows = [row('a'), row('mine', 'user'), row('b', 'user'), row('c')];
    assert.equal(resolveUnreadBoundary(rows, 'a'), 'c');
    assert.equal(resolveUnreadBoundary(rows, 'mine'), 'c');
  });

  it('does not guess without a stable seen row', () => {
    assert.equal(resolveUnreadBoundary([row('a')], undefined), undefined);
    assert.equal(resolveUnreadBoundary([row('a')], 'missing'), undefined);
    assert.equal(resolveUnreadBoundary([row('a'), row('b')], 'b'), undefined);
  });

  it('ignores rows before the seen boundary when older pages are prepended', () => {
    const rows = [row('older'), row('a'), row('b'), row('c')];
    assert.equal(resolveUnreadBoundary(rows, 'b'), 'c');
    assert.equal(nextSeenKey(rows), 'c');
  });

  it('returns no divider when only the reader wrote after the boundary', () => {
    assert.equal(resolveUnreadBoundary([row('a'), row('mine', 'user')], 'a'), undefined);
  });
});
