import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { composerDraftKey, hasComposerDraft } from '../composer-draft';

describe('composer draft keys', () => {
  it('keys session drafts by connection and session, not the project directory', () => {
    const first = composerDraftKey(JSON.stringify(['scope', '/a']), 's1');
    const moved = composerDraftKey(JSON.stringify(['scope', '/b']), 's1');
    assert.equal(first, moved);
    assert.notEqual(first, composerDraftKey(JSON.stringify(['scope', '/a']), 's2'));
    assert.equal(composerDraftKey(JSON.stringify(['scope', '/a'])), 'composer:["scope","/a"]');
  });

  it('treats text, attachments, context and quotes as a draft; ignores an empty one', () => {
    const map = new Map<string, unknown>();
    const owner = JSON.stringify(['scope', '/a']);
    assert.equal(hasComposerDraft(map, owner, 's1'), false);
    map.set(composerDraftKey(owner, 's1'), { draft: '  ', attachments: [], context: [], quotes: [] });
    assert.equal(hasComposerDraft(map, owner, 's1'), false);
    map.set(composerDraftKey(owner, 's1'), { draft: '', attachments: [], context: [], quotes: [{ id: 'q', text: 'x' }] });
    assert.equal(hasComposerDraft(map, owner, 's1'), true);
  });
});
