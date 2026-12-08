import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { describeVoiceSessionStatus, normalizeVoiceSessionName, parseVoiceSupervisionCommand, resolveVoiceSession } from '@/features/voice/model/supervision-command';

const templates = {
  listActive: 'list active sessions',
  whichWorking: 'which sessions are working',
  switchSession: 'switch voice session to {{session}}',
  delegate: 'tell session {{session}} to {{instruction}}',
  delegateSession: 'tell the {{session}} session to {{instruction}}',
  readLatest: 'read latest from session {{session}}',
  status: 'status of session {{session}}',
  returnToTarget: 'return to voice session',
};

describe('voice supervision command grammar', () => {
  it('recognizes the explicit supported command forms', () => {
    assert.deepEqual(parseVoiceSupervisionCommand('List active sessions.', templates), { type: 'list-active' });
    assert.deepEqual(parseVoiceSupervisionCommand('which sessions are working?', templates), { type: 'list-active' });
    assert.deepEqual(parseVoiceSupervisionCommand('switch voice session to Backend API', templates), { type: 'switch', name: 'Backend API' });
    assert.deepEqual(parseVoiceSupervisionCommand('read latest from session QA', templates), { type: 'read-latest', name: 'QA' });
    assert.deepEqual(parseVoiceSupervisionCommand('status of session API', templates), { type: 'status', name: 'API' });
    assert.deepEqual(parseVoiceSupervisionCommand('return to voice session', templates), { type: 'return-to-target' });
    assert.deepEqual(parseVoiceSupervisionCommand('ما الجلسات التي تعمل؟', {
      ...templates,
      whichWorking: 'ما الجلسات التي تعمل',
    }), { type: 'list-active' });
  });

  it('preserves the delegated instruction and does not parse ordinary prompts', () => {
    assert.deepEqual(parseVoiceSupervisionCommand('tell session backend to Fix the failing test: auth / token.', templates), {
      type: 'delegate', name: 'backend', instruction: 'Fix the failing test: auth / token.',
    });
    assert.deepEqual(parseVoiceSupervisionCommand('tell the backend session to investigate auth.', templates), {
      type: 'delegate', name: 'backend', instruction: 'investigate auth.',
    });
    assert.deepEqual(parseVoiceSupervisionCommand('tell session backend to Fix  the failing test', templates), {
      type: 'delegate', name: 'backend', instruction: 'Fix  the failing test',
    });
    for (const prompt of [
      'Refactor the session status component.',
      'Open settings.',
      'Switch to dark mode.',
      'Tell me how the backend session works.',
      'Add a status badge to the sessions list.',
      'Please list active sessions in the documentation.',
    ]) assert.equal(parseVoiceSupervisionCommand(prompt, templates), undefined);
    assert.equal(parseVoiceSupervisionCommand('tell session backend', templates), undefined);
  });
});

describe('voice session resolution', () => {
  const sessions = [
    { id: 'ses_alpha', title: 'Backend API', directory: '/work/server' },
    { id: 'ses_beta', title: 'Backend API', directory: '/work/mobile' },
    { id: 'ses_archived', title: 'Old backend', directory: '/work/server', time: { archived: 123 } },
  ];

  it('matches exact IDs and normalized titles, using project context to disambiguate', () => {
    assert.equal(resolveVoiceSession(sessions, 'ses_alpha').kind, 'match');
    assert.equal(resolveVoiceSession(sessions, 'SES_ALPHA').kind, 'missing');
    const local = resolveVoiceSession(sessions, ' backend   api ', { projectPath: '/work/mobile' });
    assert.equal(local.kind, 'match');
    if (local.kind === 'match') assert.equal(local.session.id, 'ses_beta');
    assert.equal(normalizeVoiceSessionName('  Café   API '), normalizeVoiceSessionName('café api'));
  });

  it('does not guess between duplicate names or resolve archived sessions', () => {
    assert.equal(resolveVoiceSession(sessions, 'Backend API').kind, 'ambiguous');
    assert.equal(resolveVoiceSession(sessions, 'Old backend').kind, 'missing');
    assert.equal(resolveVoiceSession(sessions, 'No such session').kind, 'missing');
  });
});

describe('voice session status wording', () => {
  it('uses only supplied status facts and never describes idle as completed', () => {
    assert.equal(describeVoiceSessionStatus({ status: { type: 'idle' } }), 'idle');
    assert.equal(describeVoiceSessionStatus({ status: { type: 'retry' } }), 'retrying');
    assert.equal(describeVoiceSessionStatus({ status: { type: 'busy' } }), 'working');
    assert.equal(describeVoiceSessionStatus({ status: { type: 'idle' }, needsAttention: true }), 'needs-attention');
    assert.equal(describeVoiceSessionStatus({}), 'unknown');
  });
});
