import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { matchesSessionTitle } from '@/features/chat/model/composer';
import { parseSessionMention, replaceSessionMentions, serializeSessionMention, sessionMentions } from '../opencode/session-mentions';

const first = 'ses_0123456789abcdefghijklmnop';
const second = 'ses_poabcdefghijklmnopqrstuvwx';

describe('session mentions', () => {
  it('parses and serializes complete native ids only', () => {
    assert.equal(serializeSessionMention({ id: first as `ses_${string}` }), `@session:${first}`);
    assert.equal(parseSessionMention(`@session:${first}`)?.id, first);
    assert.equal(parseSessionMention(`@session:${first}extra`), undefined);
    assert.deepEqual(sessionMentions(`See @session:${first} and ${second}`).map((mention) => mention.id), [first, second]);
  });

  it('replaces only composer context tokens, longest first', () => {
    const context = [
      { kind: 'session' as const, id: first, title: 'Auth', token: '@Auth' },
      { kind: 'session' as const, id: second, title: 'Auth refactor', token: '@Auth refactor' },
    ];
    assert.equal(
      replaceSessionMentions('Review @Auth refactor then @Auth', context),
      `Review @session:${second} then @session:${first}`,
    );
    assert.equal(replaceSessionMentions('Review @Auth refactor', []), 'Review @Auth refactor');
    assert.equal(replaceSessionMentions('Quoted @Auth text', [context[0]]), `Quoted @session:${first} text`);
    assert.equal(replaceSessionMentions('Keep @AuthOther', [{ kind: 'session' as const, id: first, title: 'Auth', token: '@Auth' }]), 'Keep @AuthOther');
    assert.equal(replaceSessionMentions('See https://example.test/@Auth', [context[0]]), 'See https://example.test/@Auth');
    assert.equal(replaceSessionMentions('Mail user@Auth', [context[0]]), 'Mail user@Auth');
    assert.equal(replaceSessionMentions('@Auth and @Auth', [context[0]]), `@session:${first} and @session:${first}`);
    assert.equal(replaceSessionMentions('Keep @AuthOther, use @Auth', [context[0]]), `Keep @AuthOther, use @session:${first}`);
  });

  it('supports multi-word title search by consecutive words', () => {
    assert.equal(matchesSessionTitle('Authentication refactor', 'auth ref'), true);
    assert.equal(matchesSessionTitle('Authentication refactor', 'auth nope'), false);
    assert.equal(matchesSessionTitle('Authentication refactor', 'fact'), false);
    assert.equal(matchesSessionTitle('Authentication refactor', 'ref'), true);
  });
});
