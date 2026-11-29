import { describe, expect, it } from 'vitest';

import { toBackgroundJob } from '@/shared/protocol/opencode/background-work';

const time = { started: 100, completed: 200 };

describe('background job projection', () => {
  it('maps every native kind and status', () => {
    expect(toBackgroundJob({ kind: 'shell', id: 'j1', sessionID: 's', status: 'running', time: { started: 100 }, shellID: 'sh1', command: 'build' }))
      .toEqual({ kind: 'shell', id: 'j1', sessionId: 's', status: 'running', startedAt: 100, shellId: 'sh1', command: 'build' });
    expect(toBackgroundJob({ kind: 'subagent', id: 'j2', sessionID: 's', status: 'error', time, childSessionID: 'c', agent: 'explore', description: 'audit' }))
      .toMatchObject({ kind: 'subagent', status: 'failed', childSessionId: 'c', completedAt: 200 });
    expect(toBackgroundJob({ kind: 'image', id: 'j3', sessionID: 's', status: 'cancelled', time, path: '/a.png', model: 'm' }))
      .toMatchObject({ kind: 'image', status: 'cancelled', path: '/a.png' });
    expect(toBackgroundJob({ kind: 'video', id: 'j4', sessionID: 's', status: 'completed', time, path: '/a.mp4' }))
      .toMatchObject({ kind: 'video', status: 'completed' });
    expect(toBackgroundJob({ kind: 'codemode', id: 'j5', sessionID: 's', status: 'running', time: { started: 100 } }))
      .toMatchObject({ kind: 'codemode', status: 'running' });
  });
});
