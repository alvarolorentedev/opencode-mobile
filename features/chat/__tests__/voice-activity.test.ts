// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import type { SessionMessageRecord, TranscriptEntry } from '@/shared/presentation/format';
import type { PendingPermissionRequest, PendingQuestionRequest } from '@/shared/protocol/opencode/client';
import type { Message, Part, Session } from '@/shared/protocol/opencode/types';

import { getLatestTurnEntries, getVoiceActivity, mergeActivityGroups } from '../model/voice-activity';

vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'android' }));
vi.mock('expo-router', () => ({ usePathname: () => '/' }));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('expo-localization', () => ({ getLocales: () => [] }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-file-system', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('@/shared/i18n/index', () => ({ getFormatLocale: () => 'en' }));

const entry = (id: string, role: 'user' | 'assistant'): TranscriptEntry => ({ id, role, createdAt: 1, text: '', details: [] });

const toolPart = (messageID: string, callID: string, status: 'running' | 'completed' | 'error'): Part => ({
  id: `${messageID}-${callID}`, sessionID: 's', messageID, type: 'tool', callID, tool: 'bash',
  state: status === 'completed'
    ? { status, input: {}, output: 'ok', title: 'Shell' }
    : status === 'error'
      ? { status, input: {}, error: 'boom' }
      : { status, input: {} },
});

const fileMutationPart = (messageID: string, callID: string, status: 'running' | 'completed'): Part => ({
  id: `${messageID}-${callID}`, sessionID: 's', messageID, type: 'tool', callID, tool: 'edit',
  state: status === 'completed'
    ? { status, input: {}, output: 'ok', title: 'src/tray.ts' }
    : { status, input: { filePath: 'src/tray.ts' } },
});

const user = (id: string, sessionID: string): SessionMessageRecord => ({
  info: { id, sessionID, role: 'user', time: { created: 1 } } as Message,
  parts: [],
});

const assistant = (id: string, sessionID: string, parts: Part[]): SessionMessageRecord => ({
  info: { id, sessionID, role: 'assistant', time: { created: 1 } } as Message,
  parts,
});

const permission = (id: string, sessionID: string): PendingPermissionRequest => ({ id, sessionID, permission: 'bash', patterns: [], always: [], metadata: {} });
const question = (id: string, sessionID: string): PendingQuestionRequest => ({ id, sessionID, questions: [] });

describe('voice activity rows', () => {
  it('keeps only the current or latest turn so an old failure cannot label a new run', () => {
    const entries = [entry('u1', 'user'), entry('a1', 'assistant'), entry('u2', 'user'), entry('a2', 'assistant')];
    expect(getLatestTurnEntries(entries).map(({ id }) => id)).toEqual(['u2', 'a2']);
    expect(getLatestTurnEntries([entry('a1', 'assistant')]).map(({ id }) => id)).toEqual(['a1']);
  });

  it('takes the live status from the newest run while it summarizes the whole turn', () => {
    const group = (key: string, status: 'idle' | 'running' | 'error', count: number) => ({
      key, kind: 'activity' as const, items: [], tools: [{ name: 'bash', count }], callCount: count, status,
    });
    const merged = mergeActivityGroups([group('a', 'error', 1), group('b', 'running', 2)]);
    expect(merged).toMatchObject({ key: 'conversation', callCount: 3, tools: [{ name: 'bash', count: 3 }], status: 'running' });
    expect(mergeActivityGroups([group('a', 'error', 1)]).status).toBe('error');
  });
});

describe('voice overlay activity', () => {
  const sessions: Pick<Session, 'id' | 'parentID' | 'title' | 'revert'>[] = [
    { id: 'a', title: 'First' }, { id: 'b', title: 'Second' }, { id: 'child', parentID: 'b', title: 'Helper' },
  ];
  const voiceActivity = (targetSessionId: string | undefined, messagesBySession: Record<string, SessionMessageRecord[]> = {}, pending: {
    pendingPermissionsBySession?: Record<string, PendingPermissionRequest[]>;
    pendingQuestionsBySession?: Record<string, PendingQuestionRequest[]>;
  } = {}, targetSessions = sessions) => getVoiceActivity({
    messagesBySession,
    pendingPermissionsBySession: pending.pendingPermissionsBySession ?? {},
    pendingQuestionsBySession: pending.pendingQuestionsBySession ?? {},
    sessions: targetSessions,
    targetSessionId,
  });
  const activityGroups = (rows: ReturnType<typeof voiceActivity>['transcriptRows']) =>
    rows.flatMap((row) => row.type === 'activity' ? [row.group] : []);

  it('shows the new active turn instead of an older failed one', () => {
    const result = voiceActivity('a', {
      a: [user('u1', 'a'), assistant('a1', 'a', [toolPart('a1', 't1', 'error')]), user('u2', 'a'), assistant('a2', 'a', [toolPart('a2', 't2', 'running')])],
    });
    const groups = activityGroups(result.transcriptRows);
    expect(groups).toHaveLength(1);
    expect(groups[0].status).toBe('running');
    expect(groups[0].items.every((item) => item.id.startsWith('a2'))).toBe(true);
  });

  it('is idle without turn activity', () => {
    expect(activityGroups(voiceActivity('a', { a: [user('u1', 'a')] }).transcriptRows)).toEqual([]);
    expect(voiceActivity(undefined).transcriptRows).toEqual([]);
  });

  it('follows a switched voice target for pending interactions', () => {
    const pending = {
      pendingPermissionsBySession: { a: [permission('pa', 'a')], b: [permission('pb', 'b')], child: [permission('pc', 'child')] },
      pendingQuestionsBySession: { b: [question('qb', 'b')] },
    };
    const first = voiceActivity('a', {}, pending);
    expect(first.pendingPermissions.map(({ id }) => id)).toEqual(['pa']);
    expect(first.pendingQuestions).toEqual([]);

    const second = voiceActivity('b', {}, pending);
    expect(second.pendingPermissions.map(({ id, sourceTitle }) => [id, sourceTitle])).toEqual([['pb', 'Second'], ['pc', 'Helper']]);
    expect(second.pendingQuestions.map(({ id, sourceTitle }) => [id, sourceTitle])).toEqual([['qb', 'Second']]);
  });

  it('follows a switched voice target for current activity', () => {
    const messagesBySession = {
      a: [user('u1', 'a'), assistant('a1', 'a', [toolPart('a1', 't1', 'running')])],
      b: [user('u2', 'b'), assistant('b1', 'b', [toolPart('b1', 't2', 'running')])],
    };
    expect(activityGroups(voiceActivity('a', messagesBySession).transcriptRows)[0].items.every(({ id }) => id.startsWith('a1'))).toBe(true);
    expect(activityGroups(voiceActivity('b', messagesBySession).transcriptRows)[0].items.every(({ id }) => id.startsWith('b1'))).toBe(true);
  });

  it('applies the target staged revert before selecting the latest turn', () => {
    const messages = {
      a: [
        user('u1', 'a'),
        assistant('a1', 'a', [toolPart('a1', 't1', 'completed')]),
        user('u2', 'a'),
        assistant('a2', 'a', [toolPart('a2', 't2', 'running')]),
      ],
    };
    const reverted = voiceActivity('a', messages, {}, [{ id: 'a', title: 'First', revert: { messageID: 'u2' } }]);
    const groups = activityGroups(reverted.transcriptRows);
    expect(groups).toHaveLength(1);
    expect(groups[0].items.every(({ id }) => id.startsWith('a1'))).toBe(true);
    expect(groups[0].status).toBe('idle');
  });

  it('shows a running file mutation that has no resolved diff row yet', () => {
    const running = voiceActivity('a', {
      a: [user('u1', 'a'), assistant('a1', 'a', [fileMutationPart('a1', 't1', 'running')])],
    });
    const groups = activityGroups(running.transcriptRows);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ status: 'running' });
    expect(groups[0].items.map((item) => item.kind === 'tool' ? [item.tool, item.status] : [item.kind, ''])).toEqual([['edit', 'running']]);

    const completed = voiceActivity('a', {
      a: [user('u1', 'a'), assistant('a1', 'a', [fileMutationPart('a1', 't1', 'completed')])],
    });
    expect(activityGroups(completed.transcriptRows)).toEqual([]);
  });

  it('does not duplicate a running mutation that already resolved a diff', () => {
    const part: Part = {
      id: 'a1-t1', sessionID: 'a', messageID: 'a1', type: 'tool', callID: 't1', tool: 'edit',
      state: { status: 'running', input: { path: 'src/tray.ts', oldString: 'old', newString: 'new' } },
    };
    const groups = activityGroups(voiceActivity('a', { a: [user('u1', 'a'), assistant('a1', 'a', [part])] }).transcriptRows);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(1);
  });
});
