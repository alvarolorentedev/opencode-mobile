import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { validateQuotes } from '@/shared/contracts/prompt-quotes';
import { buildPromptWire, parseQuoteComments } from '../opencode/prompt-composition';

const sessionId = 'ses_0123456789abcdefghijklmnop';

describe('prompt composition', () => {
  it('keeps the typed text editable and appends quote presentation exactly once', () => {
    const quotes = [{ id: 'q1', text: 'first\nsecond' }, { id: 'q2', text: 'third', comment: ' why ' }];
    const wire = buildPromptWire('Please fix this', [], quotes);
    assert.equal(wire.text, [
      'Please fix this',
      'The user quoted the following from earlier in the conversation:\n> first\n> second',
      'The user quoted the following from earlier in the conversation:\n> third\n\nThe user made the following comment regarding this quote: why',
    ].join('\n'));
    assert.equal(wire.metadata?.displayText, 'Please fix this');
    assert.deepEqual(wire.metadata?.comments, [
      { type: 'quote', text: 'first\nsecond' },
      { type: 'quote', text: 'third', comment: 'why' },
    ]);
    // A retry rebuilds the same wire payload from the editable text; it never
    // feeds the already-serialized text back in.
    assert.deepEqual(buildPromptWire('Please fix this', [], quotes), wire);
  });

  it('serializes session tokens only from composer context and resolves offsets after substitution', () => {
    const context = [
      { kind: 'session' as const, id: sessionId, title: 'Auth refactor', token: '@Auth refactor' },
      { kind: 'file' as const, path: 'src/a.ts', token: '@src/a.ts' },
    ];
    const wire = buildPromptWire('See @Auth refactor and @src/a.ts', context, [{ id: 'q', text: 'Do not mention @Auth refactor here' }]);
    assert.match(wire.text, new RegExp(`See @session:${sessionId} and @src/a\\.ts`));
    assert.equal(wire.metadata?.displayText, `See @session:${sessionId} and @src/a.ts`);
    assert.equal(wire.context.files[0]?.mention.text, '@src/a.ts');
    assert.equal(wire.context.files[0]?.mention.start, wire.metadata!.displayText.indexOf('@src/a.ts'));
    assert.equal(wire.text.startsWith(`See @session:${sessionId} and @src/a.ts`), true);
    // The quote may contain the same words, but it never creates another
    // structured mention: only the composer context produced one.
    assert.equal(wire.context.files.length, 1);
  });

  it('parses optional quote comments and validates limits', () => {
    assert.deepEqual(parseQuoteComments({ comments: [
      { type: 'quote', text: 'one', comment: ' note ' },
      { type: 'quote', text: 'two' },
      { type: 'other', text: 'ignore' },
      { type: 'quote', text: '' },
    ] }), [
      { id: 'quote-0', text: 'one', comment: 'note' },
      { id: 'quote-1', text: 'two' },
    ]);
    assert.match(validateQuotes(Array.from({ length: 6 }, (_, index) => ({ id: String(index), text: 'x' }))) ?? '', /up to 5/);
    assert.match(validateQuotes([{ id: 'long', text: 'x'.repeat(8_001) }]) ?? '', /too long/);
  });
});
