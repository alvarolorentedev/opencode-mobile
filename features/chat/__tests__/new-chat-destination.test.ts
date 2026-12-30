import { describe, expect, it } from 'vitest';

import { resetDestinationScopedState } from '../model/new-chat-destination';

const staged = {
  agent: 'build',
  model: { id: 'openai/gpt', variant: 'high' },
  unattended: true,
  context: [{ kind: 'file', path: '/repo/a.ts', token: '@a.ts' }],
  draft: '/review src',
};

describe('new chat destination reset', () => {
  it('clears staged Unattended, agent, model and context when switching servers', () => {
    expect(resetDestinationScopedState(staged, { serverChanged: true, destinationChanged: true })).toEqual({
      draft: '/review src',
      agent: undefined,
      model: undefined,
      unattended: undefined,
      context: [],
    });
  });

  it('keeps server-scoped choices but clears mention context when only the checkout changes', () => {
    expect(resetDestinationScopedState(staged, { serverChanged: false, destinationChanged: true })).toEqual({
      ...staged,
      context: [],
    });
  });

  it('keeps the staged state for the same destination', () => {
    expect(resetDestinationScopedState(staged, { serverChanged: false, destinationChanged: false })).toBe(staged);
  });
});
